// Portado de Metrica Nexus: core/models/fonts/font-layout.model.ts
import { DefaultFontId, DefaultFontFamilyName, DefaultFontPath, DefaultFontTypeFaceId, DefaultFontTypeFaceName } from '../../constants/app.constants';
export { DefaultFontTypes };
const DefaultFontTypes = {
  [DefaultFontId]: {
    id: DefaultFontId,
    name: DefaultFontFamilyName,
    typefaces: {
      [DefaultFontTypeFaceId]: {
        // NOTE: this ID must match the one in 'getFontFullId'.
        // Not importing it because utils are not available in Electron folder.
        id: `${DefaultFontId}|${DefaultFontTypeFaceId}`,
        path: DefaultFontPath,
        familyId: DefaultFontId,
        familyName: DefaultFontFamilyName,
        typefaceId: DefaultFontTypeFaceId,
        typefaceName: DefaultFontTypeFaceName
      }
    }
  }
};
