import { Buffer } from "node:buffer";
import { type AiReviewAction, buildVariant, generateId } from "@dottery/core";
import { encodePng, renderFrames } from "@dottery/core/formats";
import { renderInspectionSheet } from "@dottery/core/vision";
import type { ProjectSession, SessionResult } from "./session.js";

export function applyReviewAction(
  session: ProjectSession,
  action: AiReviewAction,
  editor: boolean,
  epoch: number,
  publish: (output: SessionResult) => void,
) {
  const review = session.aiReview;
  const editEpoch = "expectedAiEpoch" in action ? (action.expectedAiEpoch ?? epoch) : epoch;
  const editorAction = ["configure", "stop", "resume", "decide"].includes(action.type);
  if (editorAction !== editor && action.type !== "restore") {
    throw Object.assign(
      new Error(
        editorAction
          ? "This control requires an approved editor"
          : "This action requires the local AI connection",
      ),
      { statusCode: 403 },
    );
  }
  if (
    action.type === "resume" &&
    (epoch !== review.epoch ||
      (action.expectedEpoch !== undefined && action.expectedEpoch !== review.epoch))
  )
    throw Object.assign(new Error("AI stopped again; review the current stop before resuming"), {
      statusCode: 409,
    });
  const restore = (snapshot: string, user = editor, stageRevert?: true) => {
    publish(
      session.apply(
        { type: "RestoreProject", params: { snapshot, ...(stageRevert ? { stageRevert } : {}) } },
        user ? "user" : "ai:review",
        {
          label: "Restore artwork snapshot",
          requireUndo: true,
          expectedAiEpoch: editEpoch,
          trustedReview: true,
        },
      ),
    );
  };
  let details: Record<string, unknown> = {};
  switch (action.type) {
    case "configure":
    case "resume":
    case "status":
    case "plan":
    case "step":
    case "note":
      review.configure(session.project, action);
      break;
    case "stop":
      review.stop();
      break;
    case "submit":
      details = {
        checkpoint: review.submit(session.project, session.revision, action.stage, action.summary),
      };
      session.audit.annotateStage(action.stage, action.summary);
      break;
    case "decision":
      details = { checkpoint: review.decision(action.id) };
      break;
    case "decide":
      review.decide(session.project, session.revision, action.id, action.choice, (snapshot) =>
        restore(snapshot, true, true),
      );
      details = { checkpoint: review.decision(action.id) };
      break;
    case "save":
      details = { snapshot: review.saveSnapshot(session.project, session.revision, action.name) };
      session.audit.annotateStage(action.name);
      break;
    case "restore":
      restore(review.snapshot(action.id));
      break;
    case "variant": {
      if (review.state.variants.length >= 64)
        throw new RangeError("This session already contains 64 variants");
      const id = generateId();
      publish(
        session.apply(
          buildVariant(session.project, action.spriteId, id, action.name),
          "ai:review",
          {
            label: "Create artwork variant",
            requireUndo: true,
            expectedAiEpoch: editEpoch,
          },
        ),
      );
      const variant = { id, sourceId: action.spriteId, name: action.name };
      review.addVariant(variant);
      details = { variant };
      break;
    }
    case "compare": {
      const variants = review.state.variants;
      const sprites = action.ids.map((id) => {
        const variant = variants.find((entry) => entry.id === id);
        const sprite = variant && session.project.sprites.find((entry) => entry.id === id);
        if (!sprite || !variant) throw new Error("Variant does not exist in the current artwork");
        if (!sprite.frames[action.frame])
          throw new Error("Frame does not exist on one of the variants");
        return { sprite, variant };
      });
      if (
        sprites.reduce((pixels, { sprite }) => pixels + sprite.width * sprite.height, 0) > 1_048_576
      )
        throw new RangeError("Variant comparison exceeds 1,048,576 source pixels");
      const tiles = sprites.map(({ sprite, variant }) => {
        const frame = renderFrames(session.project, sprite.id, { frames: [action.frame] })[0];
        if (!frame) throw new Error("Missing variant frame");
        return { label: variant.name, image: frame.image, scale: 4 };
      });
      const sheet = renderInspectionSheet(tiles, { uniformScale: true });
      const png = encodePng(sheet.image);
      if (png.byteLength > 256 * 1024) throw new RangeError("Variant comparison exceeds 256 KiB");
      details = {
        tiles: sheet.tiles,
        width: sheet.image.width,
        height: sheet.image.height,
        png: Buffer.from(png).toString("base64"),
      };
      break;
    }
    case "promote": {
      const variant = review.state.variants.find(({ id }) => id === action.id);
      if (!variant) throw new Error("Variant does not exist in this session");
      publish(
        session.apply(
          { type: "PromoteVariant", params: { sourceId: variant.sourceId, variantId: variant.id } },
          "ai:review",
          {
            label: "Promote artwork variant",
            requireUndo: true,
            expectedAiEpoch: editEpoch,
            trustedReview: true,
          },
        ),
      );
      details = { variant };
      break;
    }
  }
  return { projectId: session.projectId, revision: session.revision, ...details };
}
