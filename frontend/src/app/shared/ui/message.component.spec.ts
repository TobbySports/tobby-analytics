import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { MessageComponent, type MessageKind } from './message.component';

describe('mensaje de un panel', () => {
  function show(text: string, kind: MessageKind = 'error', closable = false) {
    const fixture = TestBed.createComponent(MessageComponent);
    for (const [key, value] of Object.entries({ text, kind, closable })) fixture.componentRef.setInput(key, value);
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  it('un error se dice en palabras, avisa a los lectores de pantalla y guarda el texto original', () => {
    const { root } = show('io: Acceso denegado. (os error 5)');
    expect(root.querySelector('[role=alert] p')?.textContent).toContain('permisos');
    expect(root.querySelector('details code')?.textContent).toBe('io: Acceso denegado. (os error 5)');
  });

  it('una espera gira y no alarma; sin texto no ocupa sitio', () => {
    const { fixture, root } = show('Cargando el organizador…', 'busy');
    expect(root.querySelector('[role=status] .tb-spinner')).not.toBeNull();
    expect(root.querySelector('[role=alert]')).toBeNull();
    fixture.componentRef.setInput('text', '');
    fixture.detectChanges();
    expect(root.hidden).toBe(true);
    expect(root.children).toHaveLength(0);
  });

  it('se puede quitar', () => {
    const { fixture, root } = show('Selecciona al menos dos dibujos', 'error', true);
    let closed = 0;
    fixture.componentInstance.closed.subscribe(() => closed++);
    root.querySelector<HTMLButtonElement>('[aria-label="Quitar el mensaje"]')!.click();
    expect(closed).toBe(1);
  });
});
