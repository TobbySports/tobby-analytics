import { DefaultFontId, DefaultFontFamilyName, DefaultFontPath, DefaultFontTypeFaceId, DefaultFontTypeFaceName } from '../../constants/app.constants';

const typeface = {
  id: `${DefaultFontId}|${DefaultFontTypeFaceId}`,
  path: DefaultFontPath,
  familyId: DefaultFontId,
  familyName: DefaultFontFamilyName,
  typefaceId: DefaultFontTypeFaceId,
  typefaceName: DefaultFontTypeFaceName,
};

/** La letra que viene con la app; las del equipo se suman al arrancar. */
export const DefaultFontTypes = {
  [DefaultFontId]: { id: DefaultFontId, name: DefaultFontFamilyName, typefaces: { [DefaultFontTypeFaceId]: typeface } },
};
