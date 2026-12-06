import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { AppLockService } from './core/app-lock/app-lock.service';
import { StallWatchService } from './core/logging/stall-watch';
import { AppUpdatesService } from './core/pwa/app-updates.service';
import { PrefetchService } from './core/prefetch/prefetch.service';
import { AppStatusComponent } from './shared/app-status/app-status.component';
import { AppLockScreenComponent } from './shared/app-lock-screen/app-lock-screen.component';
import { QuickHideCoverComponent } from './shared/quick-hide-cover/quick-hide-cover.component';
import { QuickHideService } from './core/quick-hide/quick-hide.service';
import { Toast } from 'primeng/toast';
import { ImageObscurationToggleComponent } from './shared/image-obscuration-toggle/image-obscuration-toggle.component';
import { ThemeToggleComponent } from './shared/theme-toggle/theme-toggle.component';
import { ReleasePickerHostComponent } from './shared/release-picker/release-picker-host.component';
import { ConfirmHostComponent } from './shared/confirm-host/confirm-host.component';
import { EarlyConfirmations } from './shared/confirm-host/early-confirmations.service';

@Component({
  selector: 'app-root',
  imports: [
    RouterOutlet,
    ThemeToggleComponent,
    ImageObscurationToggleComponent,
    Toast,
    ConfirmHostComponent,
    AppLockScreenComponent,
    QuickHideCoverComponent,
    ReleasePickerHostComponent,
    AppStatusComponent,
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  constructor() {
    // App Lock and the app-switcher cover run for the whole app.
    inject(AppLockService).start();
    inject(QuickHideService).start();
    // Installable app: offline notice, "updated" notice, service worker.
    inject(AppUpdatesService).start();
    // Scene details start loading when you point at a scene, not when you open it.
    inject(PrefetchService).start();
    // Keeps a confirmation asked for before the dialog's code has loaded.
    inject(EarlyConfirmations).start();
    // Says in the log when the app stops getting answers, which the server can't see.
    inject(StallWatchService).start();
  }
}
