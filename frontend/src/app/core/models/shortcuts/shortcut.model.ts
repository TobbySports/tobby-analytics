// Portado de Metrica Nexus: core/models/shortcuts/shortcut.model.ts
import { ComponentType } from '../flexible-layout/component-type.model';
export { Scope };
enum ScopeExtendedType {
  Global = 'global',
}
const Scope = {
  ...ComponentType,
  ...ScopeExtendedType
};
// eslint-disable-next-line @typescript-eslint/no-redeclare
type Scope = ComponentType | ScopeExtendedType;
