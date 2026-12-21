import { Component, ElementRef, EventEmitter, Input, Output, ViewChild, ViewEncapsulation } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

@Component({
  selector: 'app-studio-search-input',
  standalone: true,
  imports: [CommonModule, FormsModule],
  encapsulation: ViewEncapsulation.None,
  template: `
    <div class="shortcuts-search-wrapper" [ngClass]="wrapperClass">
      <svg class="search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14">
        <circle cx="11" cy="11" r="8" />
        <line x1="21" y1="21" x2="16.65" y2="16.65" />
      </svg>
      <input #inputEl class="shortcut-search-input" [ngModel]="value"
        (ngModelChange)="onModelChange($event)" [placeholder]="placeholder" />
      <button class="clear-search-btn" *ngIf="value" (click)="clear()">✕</button>
    </div>
  `,
})
export class StudioSearchInputComponent {
  @Input() value = '';
  @Input() placeholder = 'Search...';
  @Input() wrapperClass = '';
  @Output() valueChange = new EventEmitter<string>();
  @ViewChild('inputEl') inputEl?: ElementRef<HTMLInputElement>;

  onModelChange(val: string) {
    this.value = val;
    this.valueChange.emit(val);
  }

  clear() {
    this.onModelChange('');
    this.focus();
  }

  focus() {
    this.inputEl?.nativeElement.focus();
  }

  get nativeElement(): HTMLInputElement | undefined {
    return this.inputEl?.nativeElement;
  }
}
