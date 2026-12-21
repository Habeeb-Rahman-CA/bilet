import { Component, EventEmitter, Input, Output, ViewEncapsulation } from '@angular/core';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-studio-toggle-row',
  standalone: true,
  imports: [CommonModule],
  encapsulation: ViewEncapsulation.None,
  template: `
    <div class="settings-row" (click)="toggled.emit()">
      <div class="settings-row-main">
        <span class="settings-row-label">{{ label }}</span>
        <span class="settings-row-desc" *ngIf="description">{{ description }}</span>
      </div>
      <div class="mini-toggle" [class.active]="checked">
        <div class="mini-toggle-thumb"></div>
      </div>
    </div>
  `,
})
export class StudioToggleRowComponent {
  @Input() label = '';
  @Input() description = '';
  @Input() checked = false;
  @Output() toggled = new EventEmitter<void>();
}
