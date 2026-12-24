/**
 * 卡尼 3D 檢視器（three.js）——角色介紹頁「認識卡尼」、拍照頁（合照）與大門用。
 * 這個檔案只會在打開「認識卡尼」、拍照頁加入卡尼、或大門可以使用之後才動態載入，three.js 不進首屏 bundle。
 * 素材：assets/kani/3d/（starsheep.glb、13 張臉部小圖、manifest.json，來自 StarSheep three.js 素材包 1218）。
 *
 * - 左右拖曳旋轉（鎖住上下角度）、雙指或滾輪縮放；鏡頭依畫面比例自動取景，預設整隻入鏡，最多放大 MAX_ZOOM 倍。
 * - 選表情＝只換臉（身體貼圖用模型內建那張，臉部小圖蓋上去）；選動作＝播該動作，播完淡回待機。
 * - 拍照頁用 createStill：沒有動畫迴圈，換動作或表情時才用 renderStill 算一張去背圖，平常不耗效能。
 * - 動畫資料用未壓縮的關鍵影格（壓縮版的量化會讓骨頭每格微微抖動，見 assets/kani/3d/README.md）。
 */
import {
  AnimationAction,
  AnimationMixer,
  CircleGeometry,
  Color,
  DirectionalLight,
  HemisphereLight,
  LoopOnce,
  Material,
  MathUtils,
  Mesh,
  MeshStandardMaterial,
  NeutralToneMapping,
  Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  ShadowMaterial,
  SRGBColorSpace,
  Texture,
  TextureLoader,
  Timer,
  Vector4,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { KANI_SPRITE } from '../../core/kani-pose';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export interface KaniClip {
  name: string;
  label: string;
  duration: number;
  loop: boolean;
}

export interface KaniManifest {
  model: string;
  face_material: string;
  default_expression: string;
  clips: KaniClip[];
  expressions: { key: string; label: string; texture: string }[];
  /** 身體貼圖的邊長，以及臉部小圖要蓋在哪裡 [x, y, 寬, 高]（px，左上角為原點） */
  texture_size: number;
  face_rect: [number, number, number, number];
}

const BASE = 'assets/kani/3d/';
const FLEECE_TINT = 1;
/**
 * 身體貼圖的奶油色（羊毛、臉、白袖口）在網頁上比 Blender 算圖亮、偏粉（算圖有毛髮自身陰影）。
 * 只對亮而不飽和的貼圖顏色乘上這個值，深藍、紅、金等布料顏色不受影響。
 */
const CREAM_TINT = '0.66, 0.645, 0.635';
const POLAR = 1.4; // 鏡頭固定稍微由上往下看（弧度，0＝正上方）
const ANISOTROPY = 4;
const MAX_ZOOM = 1.8; // 相對於「整隻入鏡」的預設距離
// 取景範圍（公尺）：半寬要容得下揮手（0.53；待機 0.45），高度從腳下影子到跳躍最高點
const FIT_HALF_WIDTH = 0.57;
const WIDE_CLIPS: Record<string, number> = { peek: 0.66, peek_left: 0.66 }; // 探頭會歪到 0.63，播放時鏡頭暫時退一點
const FIT_BOTTOM = -0.08;
const FIT_TOP = 1.17;
const STILL_DISTANCE = 4; // 去背圖的鏡頭距離（公尺），約是合照時的距離
const STILL_PX_PER_METRE = 1100;
/** 去背圖停在動作的第幾秒（最好看的那一格）；沒列到的停在一半 */
const STILL_TIME: Record<string, number> = { idle: 0.4, cheer_jump: 0.63, bow: 0.5, offer_ticket: 0.9, peek: 1 };
const TOP_INSET = 16; // 上方留白（px）。取景範圍和這個值，profile.css 的 .still 也要一致，切換 3D／靜態才不會跳

export class KaniViewer {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(30, 1, 0.05, 50);
  private readonly controls: OrbitControls | null = null; // 靜態圖模式沒有
  private readonly timer = new Timer();
  private readonly resize: ResizeObserver | null = null;
  private readonly visibility: IntersectionObserver | null = null;
  private readonly texLoader = new TextureLoader();
  private readonly faces = new Map<string, Promise<Texture | null>>();
  private readonly faceUniforms = {
    kaniFace: { value: null as Texture | null },
    kaniFaceRect: { value: new Vector4() },
    kaniFaceOn: { value: 0 },
  };
  private faceRequest = 0;
  private stillRequest = 0;
  private fitDistance = 0;
  private envTexture: Texture | null = null;
  private mixer: AnimationMixer | null = null;
  private actions: Record<string, AnimationAction> = {};
  private active: AnimationAction | null = null;
  private turn: { from: number; to: number; dist: number; toDist: number; t: number } | null = null;
  private disposed = false;

  /** 單次動作播完、自動回到待機時通知外面 */
  onClipChange: (name: string) => void = () => undefined;

  private constructor(
    private readonly host: HTMLElement | null, // null＝靜態圖模式
    readonly manifest: KaniManifest,
    private readonly fixedZoom: boolean,
  ) {
    const r = (this.renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' }));
    r.setPixelRatio(host ? Math.min(devicePixelRatio, 2) : 1);
    r.outputColorSpace = SRGBColorSpace;
    r.toneMapping = NeutralToneMapping;
    r.toneMappingExposure = 0.8;
    r.shadowMap.enabled = true;
    r.shadowMap.type = PCFShadowMap;
    const cv = r.domElement;
    cv.style.display = 'block';

    // 光源：RoomEnvironment 當環境光（金屬勳章、金邊才有反光），再加暖色主光、補光、輪廓光，接近 Blender 算圖的亮度
    const pmrem = new PMREMGenerator(r);
    this.envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    this.scene.environment = this.envTexture;
    this.scene.environmentIntensity = 0.8;

    this.scene.add(new HemisphereLight('#ffffff', '#b9ada0', 0.35));
    const key = new DirectionalLight('#fff7ee', 1.4);
    key.position.set(1.4, 2.8, 2.6);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.radius = 4;
    key.shadow.bias = -0.0005;
    Object.assign(key.shadow.camera, { left: -0.9, right: 0.9, top: 1.4, bottom: -0.3, near: 0.5, far: 8 });
    this.scene.add(key);
    const fill = new DirectionalLight('#eef4ff', 0.4);
    fill.position.set(-2.4, 1.2, 2);
    this.scene.add(fill);
    const rim = new DirectionalLight('#ffffff', 0.9);
    rim.position.set(-0.8, 2.2, -2.6);
    this.scene.add(rim);
    const ground = new Mesh(new CircleGeometry(0.9, 48), new ShadowMaterial({ opacity: host ? 0.18 : 0.3, color: new Color('#5a4030') }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);

    if (!host) {
      const { left, right, top, bottom } = KANI_SPRITE;
      const w = Math.round((right - left) * STILL_PX_PER_METRE);
      const h = Math.round((top - bottom) * STILL_PX_PER_METRE);
      r.setSize(w, h, false);
      // 鏡頭對著腳，再裁出去背圖要的範圍
      this.camera.position.setFromSphericalCoords(STILL_DISTANCE, POLAR, 0);
      this.camera.lookAt(0, 0, 0);
      const full = 2 * STILL_DISTANCE * Math.tan(MathUtils.degToRad(this.camera.fov / 2)) * STILL_PX_PER_METRE;
      this.camera.setViewOffset(full, full, full / 2 + left * STILL_PX_PER_METRE, full / 2 - top * STILL_PX_PER_METRE, w, h);
      return;
    }
    host.appendChild(cv);

    const c = (this.controls = new OrbitControls(this.camera, cv));
    c.target.set(0, (FIT_TOP + FIT_BOTTOM) / 2, 0);
    c.enableDamping = true;
    c.enablePan = false;
    c.minPolarAngle = c.maxPolarAngle = POLAR;
    c.rotateSpeed = 0.8;
    c.addEventListener('start', () => (this.turn = null));

    this.resize = new ResizeObserver(() => this.fit());
    this.resize.observe(host);
    this.fit();
    // 捲出畫面或分頁被隱藏時停止算圖，省手機電量
    this.visibility = new IntersectionObserver(([e]) => r.setAnimationLoop(e?.isIntersecting ? () => this.frame() : null));
    this.visibility.observe(host);
  }

  /** fixedZoom：探頭等較寬的動作不退鏡頭，卡尼大小不變；host 要夠寬（大門），否則會切到手 */
  static create(host: HTMLElement, fixedZoom = false): Promise<KaniViewer> {
    return KaniViewer.open(host, fixedZoom);
  }

  static createStill(): Promise<KaniViewer> {
    return KaniViewer.open(null);
  }

  private static async open(host: HTMLElement | null, fixedZoom = false): Promise<KaniViewer> {
    const res = await fetch(`${BASE}manifest.json`);
    if (!res.ok) throw new Error(`manifest HTTP ${res.status}`);
    const manifest = (await res.json()) as KaniManifest;
    const viewer = new KaniViewer(host, manifest, fixedZoom);
    try {
      await viewer.load();
    } catch (e) {
      viewer.dispose();
      throw e;
    }
    return viewer;
  }

  private async load(): Promise<void> {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const gltf = await loader.loadAsync(BASE + this.manifest.model);
    if (this.disposed) {
      disposeTree(gltf.scene);
      return;
    }
    const root = gltf.scene;
    const [x, y, w, h] = this.manifest.face_rect;
    const size = this.manifest.texture_size;
    this.faceUniforms.kaniFaceRect.value.set(x / size, y / size, w / size, h / size);
    root.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      o.castShadow = true;
      const mat = o.material as MeshStandardMaterial;
      if (mat.name === this.manifest.face_material) {
        if (mat.map) mat.map.anisotropy = ANISOTROPY;
        // 身體貼圖不換；臉那一塊改取臉部小圖（要在壓暗奶油色之前蓋上，顏色才會和周圍一致）
        mat.onBeforeCompile = (sh) => {
          Object.assign(sh.uniforms, this.faceUniforms);
          sh.fragmentShader =
            'uniform sampler2D kaniFace;\nuniform vec4 kaniFaceRect;\nuniform float kaniFaceOn;\n' +
            sh.fragmentShader.replace(
              '#include <map_fragment>',
              `#include <map_fragment>
              vec2 kaniUv = (vMapUv - kaniFaceRect.xy) / kaniFaceRect.zw;
              vec2 kaniIn = step(vec2(0.0), kaniUv) * step(kaniUv, vec2(1.0));
              diffuseColor.rgb = mix(diffuseColor.rgb, diffuse * texture2D(kaniFace, kaniUv).rgb, kaniIn.x * kaniIn.y * kaniFaceOn);
              float kaniCream = smoothstep(0.5, 0.7, min(min(diffuseColor.r, diffuseColor.g), diffuseColor.b));
              diffuseColor.rgb *= mix(vec3(1.0), vec3(${CREAM_TINT}), kaniCream);`,
            );
        };
        mat.customProgramCacheKey = () => 'kani-face';
      }
      // 下巴的羊毛圈（ChinFleece）顏色在模型材質裡已對齊 1222 新貼圖的羊毛色；要再壓暗就調 FLEECE_TINT
      if (mat.name === 'ChinFleece' && !mat.userData['tinted']) {
        mat.color.multiplyScalar(FLEECE_TINT);
        mat.userData['tinted'] = true;
      }
    });
    this.scene.add(root);
    // 臉部小圖合計約 130 KB，模型出來後就先抓好，之後切換不用等
    for (const e of this.manifest.expressions) void this.loadFace(e.key);

    const mixer = (this.mixer = new AnimationMixer(root));
    for (const clip of gltf.animations) {
      const a = mixer.clipAction(clip);
      const meta = this.manifest.clips.find((x) => x.name === clip.name);
      if (!meta?.loop) {
        a.setLoop(LoopOnce, 1);
        a.clampWhenFinished = true;
      }
      this.actions[clip.name] = a;
    }
    mixer.addEventListener('finished', (e) => {
      if (e.action !== this.active) return; // 播到一半被換掉的動作，不要把新動作切回待機
      this.play('idle');
      this.onClipChange('idle');
    });
    this.play('idle', 0);
  }

  play(name: string, fade = 0.25): void {
    const next = this.actions[name];
    if (!next) return;
    if (next === this.active && next.loop !== LoopOnce) return; // 已在播的循環動作（待機）不要從頭來
    next.reset().play();
    if (this.active && this.active !== next) this.active.crossFadeTo(next, fade, false);
    this.active = next;
  }

  /**
   * 靜態圖模式：擺好姿勢、換好臉，算一張去背圖（範圍見 KANI_SPRITE）。
   * 期間又選了別的、或已關閉時回傳 null。
   */
  async renderStill(clip: string, expression: string): Promise<HTMLCanvasElement | null> {
    const request = ++this.stillRequest;
    await this.setExpression(expression);
    const action = this.actions[clip];
    if (request !== this.stillRequest || this.disposed || !action || !this.mixer) return null;
    this.mixer.stopAllAction();
    action.reset().play();
    action.time = STILL_TIME[clip] ?? action.getClip().duration / 2;
    this.mixer.update(0);
    this.renderer.render(this.scene, this.camera);
    const src = this.renderer.domElement;
    const out = document.createElement('canvas');
    out.width = src.width;
    out.height = src.height;
    out.getContext('2d')!.drawImage(src, 0, 0);
    return out;
  }

  /** 只換臉：小圖下載好才蓋上去，還沒好之前維持目前的表情 */
  async setExpression(key: string): Promise<void> {
    const request = ++this.faceRequest;
    const tex = await this.loadFace(key);
    if (!tex || request !== this.faceRequest || this.disposed) return; // 期間又選了別的表情
    this.faceUniforms.kaniFace.value = tex;
    this.faceUniforms.kaniFaceOn.value = 1;
  }

  private loadFace(key: string): Promise<Texture | null> {
    let face = this.faces.get(key);
    if (face) return face;
    const e = this.manifest.expressions.find((x) => x.key === key);
    if (!e) return Promise.resolve(null);
    face = this.texLoader.loadAsync(BASE + e.texture).then(
      (tex) => {
        tex.flipY = false; // glTF 的 UV 方向
        tex.colorSpace = SRGBColorSpace;
        tex.anisotropy = ANISOTROPY;
        return tex;
      },
      (err) => {
        console.warn('[profile] 表情貼圖載入失敗', key, err);
        this.faces.delete(key); // 下次再選時重抓
        return null;
      },
    );
    this.faces.set(key, face);
    return face;
  }

  /** 鏡頭平滑轉到某個水平角度（0＝正面）；resetZoom 時一併退回整隻入鏡 */
  turnTo(az = 0, resetZoom = false): void {
    if (!this.controls) return;
    const from = this.controls.getAzimuthalAngle();
    const delta = Math.atan2(Math.sin(az - from), Math.cos(az - from)); // 走最短的方向
    const dist = this.controls.getDistance();
    const toDist = resetZoom ? this.fitDistance : dist;
    if (Math.abs(delta) > 0.01 || Math.abs(toDist - dist) > 0.01) this.turn = { from, to: from + delta, dist, toDist, t: 0 };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    this.visibility?.disconnect();
    this.resize?.disconnect();
    this.controls?.dispose();
    this.mixer?.stopAllAction();
    disposeTree(this.scene);
    this.faces.forEach((face) => void face.then((tex) => tex?.dispose()));
    this.envTexture?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  private fit(): void {
    if (!this.host || !this.controls) return;
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';

    // 依畫面比例算出「整隻入鏡」的距離：直式手機看寬度，橫式看按鈕以下的高度
    const zoom = this.fitDistance ? this.fitDistance / this.controls.getDistance() : 1;
    const tan = Math.tan(MathUtils.degToRad(this.camera.fov / 2));
    const usable = Math.max(h - TOP_INSET, h / 2);
    this.camera.aspect = w / h;
    this.camera.setViewOffset(w, h, 0, -(h - usable) / 2, w, h); // 畫面中心往下移到按鈕以下那塊的中央
    this.fitDistance = Math.max(((FIT_TOP - FIT_BOTTOM) / 2 / tan) * (h / usable), FIT_HALF_WIDTH / (tan * this.camera.aspect));
    this.controls.minDistance = this.fitDistance / MAX_ZOOM;
    this.controls.maxDistance = this.fitDistance;
    this.place(this.controls.getAzimuthalAngle(), this.fitDistance / zoom); // 尺寸變了保留目前的縮放倍率
    this.controls.update();
  }

  private place(az: number, dist: number): void {
    if (!this.controls) return;
    this.camera.position.setFromSphericalCoords(dist, POLAR, az).add(this.controls.target);
  }

  private frame(): void {
    this.timer.update();
    const dt = Math.min(this.timer.getDelta(), 0.1);
    this.mixer?.update(dt);
    const clip = this.fixedZoom ? '' : (this.active?.getClip().name ?? '');
    const wide = FIT_HALF_WIDTH / (WIDE_CLIPS[clip] ?? FIT_HALF_WIDTH);
    if (Math.abs(this.camera.zoom - wide) > 0.001) {
      this.camera.zoom = MathUtils.damp(this.camera.zoom, wide, 6, dt);
      this.camera.updateProjectionMatrix();
    }
    if (this.turn) {
      const tr = this.turn;
      tr.t = Math.min(1, tr.t + dt / 0.7);
      const k = 1 - Math.pow(1 - tr.t, 3);
      this.place(tr.from + (tr.to - tr.from) * k, tr.dist + (tr.toDist - tr.dist) * k);
      if (tr.t >= 1) this.turn = null;
    }
    this.controls?.update();
    this.renderer.render(this.scene, this.camera);
  }
}

function disposeTree(root: Object3D): void {
  root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    o.geometry.dispose();
    const mats: Material[] = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      for (const v of Object.values(m)) if (v instanceof Texture) v.dispose();
      m.dispose();
    }
  });
}
