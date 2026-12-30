import { ChangeDetectionStrategy, Component, input } from '@angular/core';

export type ToolArt = 'lasso' | 'pen' | 'marker' | 'eraser' | 'laser';

/** Los útiles de la barra flotante, a color como los de un estuche. Se dibujan de pie y se inclinan. */
@Component({
  selector: 'tb-tool-art',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true' },
  template: `
    <svg viewBox="0 0 32 32" focusable="false">
      @switch (name()) {
        @case ('lasso') {
          <path d="M10.2 19.6a10 9.3 0 1 1 6.6 3.4c-2.6 0-4.6-.9-6-2.2M10.4 19.9c.6 3.4-1.6 6-6.9 5.6" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-dasharray="3.1 3.3"/>
        }
        @case ('pen') {
          <defs>
            <linearGradient id="tb-steel"><stop offset="0" stop-color="#8d9298"/><stop offset=".38" stop-color="#f3f4f5"/><stop offset=".7" stop-color="#c3c7cb"/><stop offset="1" stop-color="#777c83"/></linearGradient>
            <linearGradient id="tb-nib"><stop offset="0" stop-color="#25b777"/><stop offset=".5" stop-color="#6ff2b8"/><stop offset="1" stop-color="#1fa56a"/></linearGradient>
          </defs>
          <g transform="rotate(40 16 16)">
            <rect x="11.6" y="-2.4" width="8.8" height="16.4" rx="2.6" fill="url(#tb-steel)"/>
            <rect x="14.5" y=".8" width="3" height="6.6" rx="1.5" fill="#3f444b"/>
            <path d="M12.6 14h6.8l-.7 5.4h-5.4z" fill="url(#tb-steel)"/>
            <path d="M12.2 19.2h7.6l.5 3.2h-8.6z" fill="#dfe2e5"/>
            <path d="M11.7 22.4h8.6L16 34.4z" fill="url(#tb-nib)"/>
            <path d="M16 34V27" stroke="#0d5a3a" stroke-width=".9"/><circle cx="16" cy="26.2" r="1.05" fill="#0d5a3a"/>
          </g>
        }
        @case ('marker') {
          <defs><linearGradient id="tb-ink"><stop offset="0" stop-color="#d8b400"/><stop offset=".35" stop-color="#fff04f"/><stop offset=".72" stop-color="#f7dc0c"/><stop offset="1" stop-color="#bf9d00"/></linearGradient></defs>
          <g transform="rotate(38 16 16)">
            <rect x="10.6" y="-2.2" width="10.8" height="20.6" rx="2.8" fill="url(#tb-ink)"/>
            <path d="M10.6 17.4h10.8l-1.9 6h-7z" fill="#cfae00"/>
            <path d="M12.7 23.4h6.6v5.2l-6.6 4.2z" fill="url(#tb-ink)"/>
            <path d="M12.8 1.6v13" stroke="#fffbd0" stroke-width="1.2" stroke-linecap="round" opacity=".75"/>
          </g>
        }
        @case ('eraser') {
          <defs>
            <linearGradient id="tb-rubber"><stop offset="0" stop-color="#ffa7b4"/><stop offset=".62" stop-color="#f4778c"/><stop offset=".64" stop-color="#d9566d"/><stop offset="1" stop-color="#c8485f"/></linearGradient>
            <linearGradient id="tb-sleeve"><stop offset="0" stop-color="#f7f7f8"/><stop offset=".62" stop-color="#d9dbde"/><stop offset=".64" stop-color="#a9adb3"/><stop offset="1" stop-color="#94989f"/></linearGradient>
          </defs>
          <g transform="rotate(38 16 16)">
            <rect x="8.8" y="-1" width="14.4" height="34" rx="3.4" fill="url(#tb-rubber)"/>
            <path d="M8.8 21.4h14.4v8.2a3.4 3.4 0 0 1-3.4 3.4h-7.6a3.4 3.4 0 0 1-3.4-3.4z" fill="url(#tb-sleeve)"/>
          </g>
        }
        @case ('laser') {
          <defs>
            <linearGradient id="tb-rod"><stop offset="0" stop-color="#5d6269"/><stop offset=".45" stop-color="#f0f1f3"/><stop offset="1" stop-color="#6b7077"/></linearGradient>
            <radialGradient id="tb-glow"><stop offset="0" stop-color="#ff2020"/><stop offset=".35" stop-color="#ff2020" stop-opacity=".75"/><stop offset="1" stop-color="#ff2020" stop-opacity="0"/></radialGradient>
          </defs>
          <g transform="rotate(42 16 16)">
            <rect x="14.2" y="2" width="3.6" height="22" rx="1.4" fill="url(#tb-rod)"/>
            <path d="M14.2 24h3.6l-.7 9.4a1.1 1.1 0 0 1-2.2 0z" fill="#a4583a"/>
            <path d="M14.9 26.5h2.2" stroke="#e7a07f" stroke-width=".8"/>
            <circle cx="16" cy="1" r="8" fill="url(#tb-glow)"/><circle cx="16" cy="1" r="2.1" fill="#ffe3e0"/>
          </g>
        }
      }
    </svg>
  `,
  styles: `
    :host { display:inline-flex; flex:none; pointer-events:none }
    svg { width:var(--art,32px); height:var(--art,32px); overflow:visible }
  `,
})
export class ToolArtComponent {
  readonly name = input.required<ToolArt>();
}
