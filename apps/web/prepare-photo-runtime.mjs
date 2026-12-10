import { cp } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const wasm = new URL('./wasm/', import.meta.resolve('@mediapipe/tasks-vision'));
const output = new URL('./.angular/photo-runtime/', import.meta.url);

await cp(fileURLToPath(wasm), fileURLToPath(output), { recursive: true });
