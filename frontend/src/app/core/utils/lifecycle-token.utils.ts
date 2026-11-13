// Portado de Metrica Nexus: core/utils/lifecycle-token.utils.ts
import { generateObjectId } from './object-id.utils';

export function generateToken(consumerId: string): string {
  return `${consumerId}:${generateObjectId()}`;
}
