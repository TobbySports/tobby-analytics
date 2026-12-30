import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** Las marcas que tienen su propia figura (las demás enseñan su miniatura real). */
export const DrawnMarks: ReadonlySet<string> = new Set(['simple-ring', 'simple-ring-dashed', 'simple-halo', 'radar', 'simple-link-ring', 'simple-link-ring-dashed', 'simple-id-ring']);

/** Figura de una marca en el césped, del color de su texto. */
@Component({
  selector: 'tb-mark-art',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true' },
  template: `
    <svg viewBox="0 0 78 36" focusable="false">
      @switch (name()) {
        @case ('simple-ring') { <ellipse cx="39" cy="18" rx="25" ry="10.4"/> }
        @case ('simple-ring-dashed') { <ellipse cx="39" cy="18" rx="25" ry="10.4" pathLength="100" stroke-dasharray="5.6 2.733"/> }
        @case ('glow-ring') {
          <ellipse class="glow" cx="39" cy="18" rx="25" ry="10.4" stroke-width="7"/>
          <ellipse cx="39" cy="18" rx="25" ry="10.4" stroke-width="3.6"/>
        }
        @case ('simple-halo') {
          <defs>
            <linearGradient id="tb-beam" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="currentColor" stop-opacity=".7"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient>
            <radialGradient id="tb-floor"><stop offset="0" stop-color="currentColor" stop-opacity=".95"/><stop offset="1" stop-color="currentColor" stop-opacity=".12"/></radialGradient>
          </defs>
          <path d="M24 25C28 17 31 9 32 1H46C47 9 50 17 54 25Z" fill="url(#tb-beam)" stroke="none"/>
          <ellipse cx="39" cy="26" rx="24.5" ry="7.6" fill="url(#tb-floor)" stroke-width="2.2"/>
        }
        @case ('radar') {
          <defs><linearGradient id="tb-sweep" x1="0" y1="0" x2="1" y2=".7"><stop offset="0" stop-color="currentColor" stop-opacity=".15"/><stop offset="1" stop-color="currentColor"/></linearGradient></defs>
          <g stroke-width="1.5" opacity=".62"><circle cx="39" cy="18" r="16"/><circle cx="39" cy="18" r="10.6"/><circle cx="39" cy="18" r="5.2"/></g>
          <path d="M39 18 40.4 2.1A16 16 0 0 1 52.9 10.1Z" fill="url(#tb-sweep)" stroke="none"/>
          <circle cx="39" cy="18" r="2.3" fill="currentColor" stroke="none"/>
        }
        @case ('simple-link-ring') { <ellipse cx="15.4" cy="18" rx="11" ry="5.2"/><ellipse cx="62.6" cy="18" rx="11" ry="5.2"/><path d="M26.4 18H51.6"/> }
        @case ('simple-link-ring-dashed') {
          <g pathLength="100"><ellipse cx="15.4" cy="18" rx="11" ry="5.2" pathLength="100" stroke-dasharray="8 4.5"/><ellipse cx="62.6" cy="18" rx="11" ry="5.2" pathLength="100" stroke-dasharray="8 4.5"/></g>
          <path d="M28.5 18H49.5" stroke-dasharray="5 3"/>
        }
        @case ('simple-id-ring') { <text x="39" y="13.6" text-anchor="middle" fill="#fff" stroke="none" font-size="14.5" font-weight="600">08</text><ellipse cx="39" cy="25.4" rx="21" ry="7.4"/> }
      }
    </svg>
  `,
  styles: `
    :host { display:block; width:100%; height:100% }
    svg { display:block; width:100%; height:100%; overflow:visible; fill:none; stroke:currentColor; stroke-width:2.5; stroke-linecap:butt }
    .glow { filter:blur(2.4px); opacity:.85 }
  `,
})
export class MarkArtComponent {
  readonly name = input.required<string>();
}
