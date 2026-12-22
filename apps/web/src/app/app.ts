import { Component, DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SwUpdate, type VersionReadyEvent } from '@angular/service-worker';
import { IonApp, IonRouterOutlet, ToastController } from '@ionic/angular';
import { filter } from 'rxjs';
import { environment } from '../environments/environment';
import { taipeiDateString } from './core/time';

@Component({
  selector: 'app-root',
  imports: [IonApp, IonRouterOutlet],
  template: `<ion-app><ion-router-outlet /></ion-app>`,
})
export class App {
  private readonly swUpdate = inject(SwUpdate);
  private readonly toast = inject(ToastController);

  constructor() {
    if (!this.swUpdate.isEnabled) return;
    this.swUpdate.versionUpdates
      .pipe(
        filter((e): e is VersionReadyEvent => e.type === 'VERSION_READY'),
        takeUntilDestroyed(inject(DestroyRef)),
      )
      .subscribe(() => void this.promptReload());
  }

  /** 有新版本時提示重新整理；部署凍結日之後不再提示（規格 §5.1） */
  private async promptReload(): Promise<void> {
    if (taipeiDateString(Date.now()) >= environment.event.freezeDate) return;
    const t = await this.toast.create({
      message: '應用程式已更新',
      position: 'top',
      buttons: [
        { text: '立即重新整理', handler: () => document.location.reload() },
        { text: '先不要', role: 'cancel' },
      ],
    });
    await t.present();
  }
}
