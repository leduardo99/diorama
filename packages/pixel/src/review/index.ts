/**
 * The review images of a pixel sheet (CHK-08, D-26): gray, silhouette, flipped, one to one, side by side, filmstrip and onion skin, made of whole
 * numbers and never a verdict. They serve the judgment rules (`rules/J-*.json`), which name the image that shows what they ask of a reviewer.
 */

export {
  REVIEW_KINDS,
  cropPicture,
  enlarged,
  extremes,
  filmstrip,
  flipped,
  gray,
  layColumn,
  layRow,
  lumaOf,
  middleGray,
  oneToOne,
  onBackground,
  onionSkin,
  pictureOf,
  shrunk,
  sideBySide,
  silhouette,
  unify,
  type Picture,
  type ReviewKind,
  type Rgb,
} from './images.js';
