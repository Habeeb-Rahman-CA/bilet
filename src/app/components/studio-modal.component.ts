import { Component, EventEmitter, Input, Output, ViewEncapsulation } from '@angular/core';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-studio-modal',
  standalone: true,
  imports: [CommonModule],
  encapsulation: ViewEncapsulation.None,
  template: `
    <div class="help-overlay" *ngIf="open" [style.z-index]="zIndex" (click)="closed.emit()">
      <div class="help-content" [ngClass]="modalClass" (click)="$event.stopPropagation()">
        <div class="modal-header" *ngIf="showHeader">
          <div class="modal-title-group">
            <span class="modal-title">{{ title }}</span>
            <span class="modal-subtitle" *ngIf="subtitle">{{ subtitle }}</span>
          </div>
          <div class="modal-header-actions">
            <ng-content select="[modal-header-actions]"></ng-content>
            <button class="modal-close-btn" (click)="closed.emit()" title="Close (Esc)">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="13" height="13">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        </div>
        <ng-content></ng-content>
      </div>
    </div>
  `,
})
export class StudioModalComponent {
  @Input() open = false;
  @Input() title = '';
  @Input() subtitle = '';
  @Input() modalClass = '';
  @Input() showHeader = true;
  @Input() zIndex: number | null = null;
  @Output() closed = new EventEmitter<void>();
}
