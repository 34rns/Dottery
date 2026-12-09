export const version = "0.0.0";

export {
  type AiReviewAction,
  type AiReviewState,
  type AiScope,
  aiReviewActionSchema,
  aiReviewStateSchema,
  type CanvasProposal,
  canvasProposalSchema,
  reviewOnlyCommands,
} from "./ai-review.js";
export { assertAiScope } from "./ai-scope.js";
export { buildVariant } from "./ai-variants.js";
export {
  type AuditArtifact,
  type AuditReplayOptions,
  AuditTrail,
  exportAuditReplay,
  exportMakingOf,
} from "./audit.js";

export { composeWithReferences } from "./compositor/index.js";
export {
  type EditorAction,
  type EditorControlEvent,
  editorActionSchema,
} from "./editor-controls.js";
export type { AuditEntry } from "./model/audit.js";
export { cloneBuffer, cloneProject, cloneSprite } from "./model/clone.js";
export {
  createCel,
  createFrame,
  createIndexedBuffer,
  createLayer,
  createLinkedCel,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
  createTag,
  generateId,
} from "./model/factories.js";
export type { ReferenceAsset, ReferenceImageDecoder, RefImage } from "./model/reference.js";
export {
  createReferenceAsset,
  DEFAULT_REFERENCE_ASSET_BYTES,
  MAX_REFERENCE_ASSET_BYTES,
  MAX_REFERENCE_ASSET_TOTAL_BYTES,
  MAX_REFERENCE_ASSETS,
  referenceAssetSchema,
  referenceHash,
  referenceMimeSchema,
  refImageSchema,
} from "./model/reference.js";
export type {
  ArtBrief,
  BlendMode,
  CanvasPin,
  Cel,
  CelLink,
  ColorMode,
  Frame,
  IndexedBuffer,
  Layer,
  Palette,
  PaletteColor,
  PixelBuffer,
  Project,
  RGBA,
  RgbaBuffer,
  Sprite,
  StyleBible,
  Tag,
  Tilemap,
  TileRef,
} from "./model/schemas.js";
export {
  artBriefSchema,
  blendModeSchema,
  canvasPinSchema,
  celLinkSchema,
  celSchema,
  colorModeSchema,
  frameSchema,
  indexedBufferSchema,
  layerSchema,
  MAX_BUFFER_BYTES,
  MAX_DIMENSION,
  paletteColorSchema,
  paletteSchema,
  pixelBufferSchema,
  projectSchema,
  rgbaBufferSchema,
  rgbaSchema,
  SCHEMA_VERSION,
  spriteSchema,
  styleBibleSchema,
  tagSchema,
  tilemapSchema,
  tileRefSchema,
  validateProject,
} from "./model/schemas.js";
export type { ProjectSnapshot } from "./model/serialization.js";
export {
  deserializeProject,
  projectSnapshotSchema,
  serializeProject,
} from "./model/serialization.js";
export {
  buildQualityFix,
  critiqueSprite,
  type QualityIssue,
  type QualityScope,
  qualityFixCategory,
  qualityTarget,
} from "./quality.js";
export { qualityRubricSchema } from "./quality-types.js";
export { compareReferenceRegions } from "./reference-quality.js";
export {
  createReferenceDraft,
  createReferenceLayerCommand,
  type ReferenceAssistMode,
  type ReferenceDraftOptions,
  type ReferenceLayerKind,
  referenceAssistOverlay,
  referenceAssistPalette,
} from "./references/assist.js";
export {
  extractReferencePalette,
  fitReferenceToCanvas,
  type PixelateReferenceOptions,
  pixelateReference,
  type ReferenceFitMode,
  referenceGridSuggestion,
} from "./references/index.js";
export { prepareReferenceSheet } from "./references/sheet.js";
export {
  checkStyle,
  type StyleReport,
  type StyleRule,
  type StyleViolation,
  styleRuleIds,
} from "./style.js";
export { getStylePreset, stylePresetIds } from "./style-presets.js";
