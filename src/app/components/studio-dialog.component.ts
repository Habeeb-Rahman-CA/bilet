import { Component, EventEmitter, Input, Output, ViewEncapsulation } from '@angular/core';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-studio-dialog',
  standalone: true,
  imports: [CommonModule],
  encapsulation: ViewEncapsulation.None,
  template: `
    <div class="help-overlay save-prompt-overlay" *ngIf="open" [style.z-index]="zIndex" (click)="closed.emit()">
      <div class="help-content prompt-modal-box" (click)="$event.stopPropagation()">
        <div class="prompt-icon-wrapper" [ngClass]="variant">
          <svg *ngIf="variant === 'warning'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="18" height="18">
            <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
            <line x1="12" y1="9" x2="12" y2="13" />
            <line x1="12" y1="17" x2="12.01" y2="17" />
          </svg>
          <svg *ngIf="variant === 'revert'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="18" height="18">
            <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
            <path d="M3 3v5h5" />
          </svg>
          <svg *ngIf="variant === 'info'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="18" height="18">
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="16" x2="12" y2="12" />
            <line x1="12" y1="8" x2="12.01" y2="8" />
          </svg>
        </div>
        <div class="prompt-text-group">
          <h3 class="prompt-title">{{ title }}</h3>
          <p class="prompt-desc">{{ description }}</p>
        </div>
        <div class="prompt-actions-row">
          <ng-content></ng-content>
        </div>
      </div>
    </div>
  `,
})
export class StudioDialogComponent {
  @Input() open = false;
  @Input() title = '';
  @Input() description = '';
  @Input() variant: 'warning' | 'revert' | 'info' = 'info';
  @Input() zIndex: number | null = null;
  @Output() closed = new EventEmitter<void>();
}
