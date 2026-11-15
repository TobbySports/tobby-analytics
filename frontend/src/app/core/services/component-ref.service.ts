import { ComponentRef, EnvironmentInjector, Injectable, Type, createComponent, inject } from '@angular/core';

/** Crea componentes Angular sueltos (fuera de un template), ej. para paneles o popups dinamicos. */
@Injectable({ providedIn: 'root' })
export class ComponentRefService {
  private readonly _environmentInjector = inject(EnvironmentInjector);

  createComponentRef<T>(component: Type<T>): ComponentRef<T> {
    return createComponent(component, { environmentInjector: this._environmentInjector });
  }

  removeComponentRef(componentRef: ComponentRef<unknown>): void {
    componentRef.destroy();
  }
}
