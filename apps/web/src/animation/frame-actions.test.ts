/** biome-ignore-all lint/style/noNonNullAssertion: Fixed fixtures contain the asserted records. */
import {
  createCel,
  createFrame,
  createLayer,
  createLinkedCel,
  createPalette,
  createProject,
  createSprite,
  type Project,
  serializeProject,
} from "@dottery/core";
import { History } from "@dottery/core/commands";
import { fromAscii, toAscii } from "@dottery/core/raster";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import {
  deleteCelAction,
  deleteFrameAction,
  deleteTagAction,
  duplicateFrameAction,
  durationAction,
  type FrameAction,
  linkPreviousCelAction,
  moveFrameAction,
  newCelAction,
  newEmptyFrameAction,
  pingPongAction,
  reverseFramesAction,
  submitFrameAction,
  tagAction,
  tweenOffsetAction,
  unlinkCelAction,
} from "./frame-actions.js";
import { Timeline } from "./Timeline.js";

const zero = { r: 0, g: 0, b: 0, a: 0 };
const red = { r: 255, g: 0, b: 0, a: 255 };
const blue = { r: 0, g: 0, b: 255, a: 255 };

function fixture(mode: "rgba" | "indexed" = "rgba") {
  const legend = mode === "rgba" ? { ".": zero, R: red, B: blue } : { ".": 0, R: 1, B: 2 };
  const owner = createCel({
    layerId: "ink",
    frameIndex: 0,
    x: -1,
    y: -2,
    buffer: fromAscii("R.", legend, mode),
  });
  const project = createProject({
    id: "project",
    palettes: [createPalette({ id: "palette", colors: [zero, red, blue] })],
    sprites: [
      createSprite({
        id: "sprite",
        width: 2,
        height: 1,
        colorMode: mode,
        paletteId: "palette",
        layers: [
          createLayer({ id: "group", type: "group", name: "Group" }),
          createLayer({ id: "ink", parentId: "group", name: "Ink" }),
          createLayer({ id: "other", name: "Other" }),
        ],
        frames: [80, 120, 200, 300].map((durationMs, index) => createFrame({ index, durationMs })),
        cels: [
          owner,
          createCel({
            layerId: "ink",
            frameIndex: 1,
            x: 9,
            y: 9,
            buffer: fromAscii("B.", legend, mode),
          }),
          createCel({
            layerId: "ink",
            frameIndex: 3,
            x: 2,
            y: 1,
            buffer: fromAscii(".R", legend, mode),
          }),
          createLinkedCel(owner, { layerId: "other", frameIndex: 2 }),
        ],
      }),
    ],
  });
  return { project, history: new History(project), legend };
}
const sprite = (project: Project) => project.sprites[0]!;
const cel = (project: Project, frameIndex: number, layerId = "ink") =>
  sprite(project).cels.find(
    (entry) => entry.frameIndex === frameIndex && entry.layerId === layerId,
  )!;
function execute(history: History, action: FrameAction) {
  history.execute(action.command, { label: action.label });
}
function roundTrip(project: Project, history: History, before: string) {
  const after = serializeProject(project);
  expect(history.undoCount).toBe(1);
  history.undo();
  expect(serializeProject(project)).toBe(before);
  history.redo();
  expect(serializeProject(project)).toBe(after);
}

describe("timeline frame commands", () => {
  test("empty frames and explicit cel creation keep the canvas pin guide metadata-only", () => {
    const { project, history } = fixture();
    history.execute({
      type: "AddLayer",
      params: { spriteId: "sprite", layer: createLayer({ id: "drawing-guide", isGuide: true }) },
    });
    history.execute({
      type: "AddCanvasPin",
      params: {
        spriteId: "sprite",
        guideId: "pin-guide",
        pin: {
          id: "pin",
          label: "fix-shape",
          frame: 0,
          x: 0,
          y: 0,
          width: 1,
          height: 1,
          resolved: false,
        },
      },
    });
    const before = serializeProject(project);
    const count = history.undoCount;

    execute(history, newEmptyFrameAction(sprite(project), 0));
    expect(sprite(project).frames).toHaveLength(5);
    expect(
      sprite(project)
        .cels.filter(({ frameIndex }) => frameIndex === 0)
        .map(({ layerId }) => layerId)
        .sort(),
    ).toEqual(["drawing-guide", "ink", "other"]);
    expect(sprite(project).layers.find(({ id }) => id === "pin-guide")?.pins?.[0]?.frame).toBe(1);
    expect(() => newCelAction(sprite(project), "pin-guide", 0)).toThrow(/image layer|pin guide/i);
    expect(history.undoCount).toBe(count + 1);
    history.undo();
    expect(serializeProject(project)).toBe(before);
  });

  test.each(["rgba", "indexed"] as const)(
    "empty %s frame inserts transparent paintable image cels atomically",
    (mode) => {
      const { project, history, legend } = fixture(mode);
      const before = serializeProject(project);
      const action = newEmptyFrameAction(sprite(project), 1);
      expect(serializeProject(project)).toBe(before);
      execute(history, action);
      expect(sprite(project).frames.map((frame) => frame.durationMs)).toEqual([
        80, 120, 120, 200, 300,
      ]);
      expect(
        sprite(project)
          .cels.filter((entry) => entry.frameIndex === 1)
          .map((entry) => entry.layerId)
          .sort(),
      ).toEqual(["ink", "other"]);
      for (const id of ["ink", "other"]) {
        expect(toAscii(cel(project, 1, id).buffer, legend)).toBe("..");
        expect(cel(project, 1, id)).toMatchObject({ x: 0, y: 0 });
      }
      expect(cel(project, 3, "other").linkedTo).toEqual({ layerId: "ink", frameIndex: 0 });
      roundTrip(project, history, before);
      history.execute({
        type: "SetPixels",
        params: {
          target: { spriteId: "sprite", layerId: "ink", frameIndex: 1 },
          pixels: [{ x: 1, y: 0, color: mode === "rgba" ? red : 1 }],
        },
      });
      expect(toAscii(cel(project, 1).buffer, legend)).toBe(".R");
    },
  );

  test("copy retains exact duration and independent pixels; delete promotes a linked owner", () => {
    const { project, history, legend } = fixture();
    const before = serializeProject(project);
    execute(history, duplicateFrameAction(sprite(project), 0));
    expect(sprite(project).frames.map((frame) => frame.durationMs)).toEqual([
      80, 80, 120, 200, 300,
    ]);
    expect(toAscii(cel(project, 1).buffer, legend)).toBe("R.");
    expect(cel(project, 1).buffer.data).not.toBe(cel(project, 0).buffer.data);
    roundTrip(project, history, before);
    history.undo();
    execute(history, deleteFrameAction(sprite(project), 0));
    expect(sprite(project).frames.map((frame) => frame.durationMs)).toEqual([120, 200, 300]);
    expect(cel(project, 1, "other").linkedTo).toBeUndefined();
    expect(toAscii(cel(project, 1, "other").buffer, legend)).toBe("R.");
    roundTrip(project, history, before);
  });

  test("move reindexes links, and reverse reorders every frame as one undo step", () => {
    const { project, history } = fixture();
    const before = serializeProject(project);
    execute(history, moveFrameAction(sprite(project), 0, 3)!);
    expect(sprite(project).frames.map((frame) => frame.durationMs)).toEqual([120, 200, 300, 80]);
    expect(cel(project, 1, "other").linkedTo).toEqual({ layerId: "ink", frameIndex: 3 });
    roundTrip(project, history, before);
    history.undo();
    execute(history, reverseFramesAction(sprite(project))!);
    expect(sprite(project).frames.map((frame) => frame.durationMs)).toEqual([300, 200, 120, 80]);
    expect(cel(project, 1, "other").linkedTo).toEqual({ layerId: "ink", frameIndex: 3 });
    roundTrip(project, history, before);
  });

  test("ping-pong appends reversed interior frames without repeated turning endpoints", () => {
    const { project, history, legend } = fixture();
    const before = serializeProject(project);
    execute(history, pingPongAction(sprite(project))!);
    expect(sprite(project).frames.map((frame) => frame.durationMs)).toEqual([
      80, 120, 200, 300, 200, 120,
    ]);
    expect(toAscii(cel(project, 5).buffer, legend)).toBe("B.");
    expect(cel(project, 4, "other").buffer.data).not.toBe(cel(project, 2, "other").buffer.data);
    expect(toAscii(cel(project, 4, "other").buffer, legend)).toBe("R.");
    roundTrip(project, history, before);
  });

  test("reverse maps original tag ranges once without intermediate move expansion", () => {
    const { project, history } = fixture();
    execute(
      history,
      tagAction(sprite(project), {
        name: "Middle",
        from: 1,
        to: 2,
        direction: "reverse",
        repeat: 3,
      }),
    );
    const before = serializeProject(project);
    const count = history.undoCount;
    execute(history, reverseFramesAction(sprite(project))!);
    expect(sprite(project).tags).toEqual([
      { name: "Middle", from: 1, to: 2, direction: "reverse", repeat: 3 },
    ]);
    expect(history.undoCount).toBe(count + 1);
    history.undo();
    expect(serializeProject(project)).toBe(before);
  });

  test("multi-frame durations preserve unselected exact millisecond values", () => {
    const { project, history } = fixture();
    const before = serializeProject(project);
    execute(history, durationAction(sprite(project), [3, 1, 1], 137));
    expect(sprite(project).frames.map((frame) => frame.durationMs)).toEqual([80, 137, 200, 137]);
    roundTrip(project, history, before);
    expect(() => durationAction(sprite(project), [], 100)).toThrow();
    expect(() => durationAction(sprite(project), [1], 12.5)).toThrow();
    expect(() => moveFrameAction(sprite(project), 0, 4)).toThrow();
  });

  test.each([newEmptyFrameAction, reverseFramesAction, pingPongAction])(
    "protected reindexing rejects the whole action without history or selection changes",
    (build) => {
      const { project, history } = fixture();
      history.execute({
        type: "SetLayerProperties",
        params: { spriteId: "sprite", layerId: "group", locked: true },
      });
      const before = serializeProject(project);
      const count = history.undoCount;
      const selected: number[] = [];
      expect(() =>
        submitFrameAction(
          build(sprite(project), 1)!,
          (command) => history.execute(command),
          (_id, index) => selected.push(index),
          "ink",
        ),
      ).toThrow();
      expect(serializeProject(project)).toBe(before);
      expect(history.undoCount).toBe(count);
      expect(selected).toEqual([]);
    },
  );
});

describe("timeline cel and tag commands", () => {
  test.each(["rgba", "indexed"] as const)(
    "tween %s offsets preserves existing content and copies missing cels through commands",
    (mode) => {
      const { project, history, legend } = fixture(mode);
      const before = serializeProject(project);
      execute(history, tweenOffsetAction(sprite(project), "ink", 0, 3));
      expect([0, 1, 2, 3].map((index) => [cel(project, index).x, cel(project, index).y])).toEqual([
        [-1, -2],
        [0, -1],
        [1, 0],
        [2, 1],
      ]);
      expect(toAscii(cel(project, 1).buffer, legend)).toBe("B.");
      expect(toAscii(cel(project, 2).buffer, legend)).toBe("R.");
      expect(cel(project, 2).buffer.data).not.toBe(cel(project, 0).buffer.data);
      expect(cel(project, 2, "other").linkedTo).toEqual({ layerId: "ink", frameIndex: 0 });
      roundTrip(project, history, before);
    },
  );

  test("tween rounds negative half coordinates toward positive infinity and rejects empty keyframes", () => {
    const { project, history } = fixture();
    history.execute({
      type: "MoveCel",
      params: { target: { spriteId: "sprite", layerId: "ink", frameIndex: 3 }, x: 0, y: -1 },
    });
    history.execute({
      type: "MoveCel",
      params: { target: { spriteId: "sprite", layerId: "ink", frameIndex: 0 }, x: -1, y: -2 },
    });
    execute(history, tweenOffsetAction(sprite(project), "ink", 1, 3));
    expect(cel(project, 2)).toMatchObject({ x: 5, y: 4 });
    const second = fixture();
    second.history.execute({
      type: "MoveCel",
      params: { target: { spriteId: "sprite", layerId: "ink", frameIndex: 1 }, x: -1, y: -2 },
    });
    second.history.execute({
      type: "MoveCel",
      params: { target: { spriteId: "sprite", layerId: "ink", frameIndex: 3 }, x: 0, y: -1 },
    });
    execute(second.history, tweenOffsetAction(sprite(second.project), "ink", 1, 3));
    expect(cel(second.project, 2)).toMatchObject({ x: 0, y: -1 });
    expect(() => tweenOffsetAction(sprite(second.project), "other", 0, 3)).toThrow();
    expect(() => tweenOffsetAction(sprite(project), "ink", 2, 3)).toThrow();
    expect(() => tweenOffsetAction(sprite(project), "ink", 0, 4)).toThrow();
  });

  test("new/delete cel uses the explicit selected cell; groups and missing layers never fall back", () => {
    const { project, history, legend } = fixture();
    const before = serializeProject(project);
    execute(history, newCelAction(sprite(project), "ink", 2));
    expect(toAscii(cel(project, 2).buffer, legend)).toBe("..");
    roundTrip(project, history, before);
    history.undo();
    execute(history, deleteCelAction(sprite(project), "ink", 0));
    expect(cel(project, 0)).toBeUndefined();
    expect(cel(project, 2, "other").linkedTo).toBeUndefined();
    roundTrip(project, history, before);
    for (const id of ["group", "missing", ""]) {
      expect(() => newCelAction(sprite(project), id, 2)).toThrow();
      expect(() => linkPreviousCelAction(sprite(project), id, 1)).toThrow();
      expect(() => tweenOffsetAction(sprite(project), id, 0, 3)).toThrow();
    }
    expect(() => newCelAction(sprite(project), "ink", 1)).toThrow();
  });

  test("link normalizes previous linked cel to its owner and unlink detaches bytes with undo", () => {
    const { project, history } = fixture();
    execute(history, linkPreviousCelAction(sprite(project), "ink", 1));
    execute(history, linkPreviousCelAction(sprite(project), "ink", 2));
    expect(cel(project, 2).linkedTo).toEqual({ layerId: "ink", frameIndex: 0 });
    expect(cel(project, 2).buffer).toBe(cel(project, 0).buffer);
    const before = serializeProject(project);
    const count = history.undoCount;
    execute(history, unlinkCelAction(sprite(project), "ink", 2));
    expect(cel(project, 2).linkedTo).toBeUndefined();
    expect(cel(project, 2).buffer.data).not.toBe(cel(project, 0).buffer.data);
    expect(history.undoCount).toBe(count + 1);
    history.undo();
    expect(serializeProject(project)).toBe(before);
    expect(cel(project, 2).buffer).toBe(cel(project, 0).buffer);
  });

  test("tween moves a linked interior cel without replacing its pixels or ownership", () => {
    const { project, history, legend } = fixture();
    execute(history, linkPreviousCelAction(sprite(project), "ink", 1));
    const before = serializeProject(project);
    const count = history.undoCount;
    execute(history, tweenOffsetAction(sprite(project), "ink", 0, 3));
    expect(cel(project, 1)).toMatchObject({
      x: 0,
      y: -1,
      linkedTo: { layerId: "ink", frameIndex: 0 },
    });
    expect(cel(project, 1).buffer).toBe(cel(project, 0).buffer);
    expect(toAscii(cel(project, 0).buffer, legend)).toBe("R.");
    expect(history.undoCount).toBe(count + 1);
    history.undo();
    expect(serializeProject(project)).toBe(before);
  });

  test("tween and new cel reject locked ancestors atomically", () => {
    const { project, history } = fixture();
    history.execute({
      type: "SetLayerProperties",
      params: { spriteId: "sprite", layerId: "group", locked: true },
    });
    const before = serializeProject(project);
    const count = history.undoCount;
    for (const action of [
      tweenOffsetAction(sprite(project), "ink", 0, 3),
      newCelAction(sprite(project), "ink", 2),
    ]) {
      expect(() => execute(history, action)).toThrow();
      expect(serializeProject(project)).toBe(before);
      expect(history.undoCount).toBe(count);
    }
  });

  test("named tag creation, rename/edit and deletion retain range/direction/repeat exactly", () => {
    const { project, history } = fixture();
    const before = serializeProject(project);
    execute(
      history,
      tagAction(sprite(project), {
        name: "Walk",
        from: 1,
        to: 3,
        direction: "pingpong",
        repeat: 4,
      }),
    );
    expect(sprite(project).tags).toEqual([
      { name: "Walk", from: 1, to: 3, direction: "pingpong", repeat: 4 },
    ]);
    roundTrip(project, history, before);
    const tagged = serializeProject(project);
    execute(
      history,
      tagAction(
        sprite(project),
        { name: "Back", from: 0, to: 2, direction: "reverse", repeat: 0 },
        "Walk",
      ),
    );
    expect(sprite(project).tags).toEqual([
      { name: "Back", from: 0, to: 2, direction: "reverse", repeat: 0 },
    ]);
    history.undo();
    expect(serializeProject(project)).toBe(tagged);
    execute(history, deleteTagAction(sprite(project), "Walk"));
    expect(sprite(project).tags).toEqual([]);
    history.undo();
    expect(serializeProject(project)).toBe(tagged);
    expect(() =>
      tagAction(sprite(project), { name: "Walk", from: 0, to: 1, direction: "forward", repeat: 1 }),
    ).toThrow();
  });

  test("selection follows successful commit and not a rejected locked edit", () => {
    const { project, history } = fixture();
    const selected: [string, number][] = [];
    submitFrameAction(
      duplicateFrameAction(sprite(project), 1),
      (command) => history.execute(command),
      (id, index) => {
        expect(sprite(project).frames).toHaveLength(5);
        selected.push([id, index]);
      },
      "group",
    );
    expect(selected).toEqual([["group", 2]]);
  });
});

test("timeline renders all layer/cel rows, exact durations and native editing controls", () => {
  const { project } = fixture();
  const html = renderToStaticMarkup(
    createElement(Timeline, {
      sprite: sprite(project),
      frameIndex: 2,
      layerId: "ink",
      revision: 0,
      onSelect: () => {},
      onCommand: () => {},
      error: () => {},
      playing: false,
      onTogglePlay: () => {},
      onPause: () => {},
      loop: true,
      onLoop: () => {},
      speed: 1,
      onSpeed: () => {},
      tagName: "",
      onTag: () => {},
    }),
  );
  expect(html).toContain('aria-label="Ink, frame 3, empty"');
  expect(html).toContain('aria-label="Other, frame 3, linked"');
  expect(html).toContain('aria-label="Group, frame 3, group"');
  expect(html).toContain("300 ms");
  expect(html).toContain("New empty frame");
  expect(html).toContain("Tween offset");
  expect(html).toContain('aria-label="Timeline zoom"');
});
