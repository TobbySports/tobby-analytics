import { ComponentType } from '../flexible-layout/component-type.model';

/** Dónde vale un atajo: en un panel concreto o en toda la app. */
export const Scope = { ...ComponentType, Global: 'global' } as const;
export type Scope = (typeof Scope)[keyof typeof Scope];
