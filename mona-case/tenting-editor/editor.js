"use strict";

const {cases, totem, monaSource} = window.caseGeometry;
const get = id => document.getElementById(id);
const drawing = get("drawing");
const round = (value, precision = 100) => Math.round(value * precision) / precision;
const caseLayout = {
  right: {x: 16, y: 14, label: "오른쪽 케이스"},
  left: {x: 127, y: 14, label: "왼쪽 케이스"},
};
const mirrorWidth = round((cases.right.size[0] + cases.left.size[0]) / 2);
const mirrorX = x => round(mirrorWidth - x);
const mirrorAxis = (caseLayout.right.x + caseLayout.left.x + mirrorWidth) / 2;
const defaultFoot = {width: 9, length: 51, height: 4};
const edgeMargin = 1.5;
const featureMargin = 0.8;
const initialCamera = {x: 0, y: 0, width: 236, height: 149};
const storageKey = "mona2-inset-tenting-layout-v1";
const placementNames = ["R · 바깥쪽", "R · 안쪽", "L · 안쪽", "L · 바깥쪽"];
const pairedLegIndices = [3, 2, 1, 0];
const sameSideLegIndices = [1, 0, 3, 2];
const photoPlacement = {y: 33.13, legs: [
  {side: "right", x: 14.65, angle: 0},
  {side: "right", x: 76.70, angle: 0},
  {side: "left", x: mirrorX(76.70), angle: 0},
  {side: "left", x: mirrorX(14.65), angle: 0},
]};
const clearPlacement = {y: 39, legs: [
  {side: "right", x: 20.5, angle: 10},
  {side: "right", x: 51, angle: 0},
  {side: "left", x: mirrorX(51), angle: 0},
  {side: "left", x: mirrorX(20.5), angle: -10},
]};
const legCount = placementNames.length;
const magnetRows = [
  {key: "magnet", label: "상단 자석 홈"},
  {key: "fixedMagnet", label: "하단 자석 홈"},
];
const magnetAngleReference = "vertical-upper-inner";
const magnetFeatures = magnetRows.flatMap((row, rowIndex) => photoPlacement.legs.map(({side}, index) => {
  const position = index === 1 || index === 2 ? "inner" : "outer";
  const feature = cases[side].holes.find(hole => hole[row.key]?.position === position);
  const design = feature[row.key];
  const baseAngle = rowIndex === 0 && position === "inner" ? verticalSlotCorrection(design.notch) : 0;
  return {side, ...design, row, baseAngle, name: placementNames[index],
    pairedIndex: rowIndex * legCount + pairedLegIndices[index]};
}));
const ringOffset = legCount + magnetFeatures.length;
const ringSources = [
  {side: "right", center: [14.54225, -11.65]},
  {side: "left", center: [-174.5, -7.59]},
];
const bumperOffset = ringOffset + ringSources.length;
const bumperDiameter = 9.2;
const bumperRadius = bumperDiameter / 2;
const bumperPocketDepth = 1;
const bumperCenterSpacing = bumperDiameter + 1.5;
const chamferFaceWidth = 12;
const chamferRun = chamferFaceWidth / Math.SQRT2;
const chamferEnd = 119.43;
const bumperFaces = Object.keys(caseLayout).map(bumperFace);
const bumperSlots = bumperFaces.flatMap(face => [1, 2].map(slot => ({face, slot})));
const pairedBumperIndex = index => bumperSlots.length - 1 - index;
const magnetSelected = () => selected >= legCount && selected < ringOffset;
const selectedMagnet = () => selected - legCount;
const ringSelected = () => selected >= ringOffset && selected < bumperOffset;
const selectedRing = () => selected - ringOffset;
const bumperSelected = () => selected >= bumperOffset;
const selectedBumper = () => selected - bumperOffset;
const fields = {
  "leg-x": {key: "x", leg: true},
  "leg-y": {key: "y"},
  "leg-angle": {key: "angle", leg: true},
  "foot-width": {key: "width", foot: true},
  "foot-length": {key: "length", foot: true},
  "foot-height": {key: "height", foot: true},
  extension: {key: "extension"},
  backing: {key: "backing"},
  "xy-fit": {key: "xyFit"},
  "z-fit": {key: "zFit"},
};
const defaultSettings = {extension: 1, backing: 1.5, xyFit: 0.25, zFit: 0.3};
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const fixed = (value, digits = 2) => value.toFixed(digits);
const mm = (value, digits = 2) => `${fixed(value, digits)} mm`;
const normalizeAngle = angle => ((angle + 180) % 360 + 360) % 360 - 180;
let selected = 0;
let view = "plan";
let camera = {...initialCamera};
let drag = null;
let toastTimeout;

function bumperFace(side) {
  const outline = cases[side].outline;
  const start = chamferEnd - chamferRun;
  const farEdge = chamferEnd;
  const xAtFarEdge = edges(outline).flatMap(([[ax, ay], [bx, by]]) =>
    (ay > farEdge) === (by > farEdge) ? [] : [ax + (bx - ax) * (farEdge - ay) / (by - ay)]);
  // Reserve a little stock around the rounded corners of the terminal edge.
  return {side, start, farEdge, minX: Math.min(...xAtFarEdge) + .05, maxX: Math.max(...xAtFarEdge) - .05};
}

function bumperPosition({side, start, farEdge, minX, maxX}, x, y, peer, slot) {
  const radiusY = bumperRadius / Math.SQRT2;
  const within = (value, min, max, precision = 100) => clamp(round(value, precision),
    Math.ceil(min * precision - 1e-8) / precision, Math.floor(max * precision + 1e-8) / precision);
  const min = peer && slot === 2 ? peer.x + bumperCenterSpacing : minX + bumperRadius;
  const max = peer && slot === 1 ? peer.x - bumperCenterSpacing : maxX - bumperRadius;
  return {side, x: within(x, min, max), y: within(y, start + radiusY, farEdge - radiusY, 10000)};
}

function defaultBumper(face, slot) {
  const {minX, maxX, start, farEdge} = face;
  return bumperPosition(face, minX + (maxX - minX) * (slot === 1 ? .25 : .75), (start + farEdge) / 2);
}

function setMirroredBumper(centers, index, x, y, peer) {
  const pair = pairedBumperIndex(index);
  const {face, slot} = bumperSlots[index];
  const opposite = bumperSlots[pair].face;
  const common = {
    side: face.side,
    minX: Math.max(face.minX, mirrorWidth - opposite.maxX),
    maxX: Math.min(face.maxX, mirrorWidth - opposite.minX),
    start: Math.max(face.start, opposite.start),
    farEdge: Math.min(face.farEdge, opposite.farEdge),
  };
  const position = bumperPosition(common, x, y, peer, slot);
  centers[index] = position;
  centers[pair] = {side: opposite.side, x: mirrorX(position.x), y: position.y};
}

function alignBumperPairs(centers) {
  const aligned = [...centers];
  for (let index = 0; index < centers.length / 2; index++) {
    const current = centers[index];
    const opposite = centers[pairedBumperIndex(index)];
    setMirroredBumper(aligned, index, (current.x + mirrorX(opposite.x)) / 2, (current.y + opposite.y) / 2);
  }
  const [first, second] = aligned;
  if (round(second.x - first.x) < bumperCenterSpacing) {
    setMirroredBumper(aligned, 0, second.x - bumperCenterSpacing, first.y);
    setMirroredBumper(aligned, 1, aligned[0].x + bumperCenterSpacing, second.y);
  }
  return aligned;
}

function freshState() {
  return {
    y: photoPlacement.y,
    legs: photoPlacement.legs.map(leg => ({...leg})),
    magnets: originalMagnetPositions(),
    rings: {
      visible: false, outerDiameter: 56, innerDiameter: 44,
      centers: alignRingCenters(ringSources.map(({side, center: [stlX, stlY]}) => {
        const {origin, signs} = cases[side];
        return {side, x: round(stlY * signs[0] - origin[0]), y: round(stlX * signs[1] - origin[1])};
      })),
    },
    bumpers: {visible: true, centers: alignBumperPairs(bumperSlots.map(({face, slot}) => defaultBumper(face, slot)))},
    footContact: {enabled: false, align: true, toeOffset: -20, thumbAngle: 0},
    foot: {...defaultFoot},
    ...defaultSettings,
  };
}

function originalMagnetPositions() {
  const magnets = magnetFeatures.map(({center: [x, y]}) => ({x, y, angle: 0}));
  alignLowerMagnetY(magnets);
  return magnets;
}

function alignLowerMagnetY(magnets, y) {
  const lower = magnets.slice(legCount);
  // Keep the row nearest its old positions when opening a previously saved layout.
  const sharedY = y ?? round(lower.reduce((sum, magnet) => sum + magnet.y, 0) / lower.length);
  for (const magnet of lower) magnet.y = sharedY;
}

function checkedState(data) {
  if (data.version !== 1 || data.model?.sha256 !== monaSource.sha256 ||
      !Array.isArray(data.legs) || data.legs.length !== photoPlacement.legs.length) {
    throw new Error("Unsupported layout");
  }
  const result = freshState();
  const readNumber = (id, value) => {
    const {min, max} = get(id);
    if (!Number.isFinite(value) || value < Number(min) || value > Number(max)) {
      throw new Error("Invalid layout value");
    }
    return value;
  };
  const readMagnet = ({x, y, angle}) => ({
    x: readNumber("leg-x", x), y: readNumber("leg-y", y),
    angle: normalizeAngle(readNumber("leg-angle", angle ?? 0)),
  });
  result.legs = data.legs.map((leg, index) => {
    if (leg.side !== photoPlacement.legs[index].side) throw new Error("Invalid case side");
    return {
      side: leg.side, x: readNumber("leg-x", leg.x),
      angle: normalizeAngle(readNumber("leg-angle", leg.angle)),
    };
  });
  if (data.footContact !== undefined) {
    const {enabled, align, toeOffset, thumbAngle, referenceY, baseAngles} = data.footContact;
    if (typeof enabled !== "boolean" || typeof align !== "boolean" ||
        !Array.isArray(baseAngles) || baseAngles.length !== legCount) throw new Error("Invalid foot contact experiment");
    result.y = readNumber("leg-y", referenceY);
    result.legs.forEach((leg, index) => { leg.angle = normalizeAngle(readNumber("leg-angle", baseAngles[index])); });
    result.footContact = {enabled, align, toeOffset: readNumber("foot-contact-offset", toeOffset),
      thumbAngle: normalizeAngle(readNumber("leg-angle", thumbAngle))};
  } else {
    // Older layouts could store different Y positions. Keep the nearest shared position.
    const ySum = data.legs.reduce((sum, leg) => sum + readNumber("leg-y", leg.y), 0);
    result.y = round(ySum / data.legs.length);
    result.footContact.thumbAngle = result.legs[rightThumbLeg(result.legs)].angle;
  }
  if (data.magnets !== undefined) {
    if (!Array.isArray(data.magnets) || data.magnets.length !== legCount) {
      throw new Error("Invalid magnet layout");
    }
    data.magnets.forEach((magnet, index) => {
      const source = magnetFeatures[index];
      if (magnet.side !== source.side || magnet.position !== source.position) {
        throw new Error("Invalid magnet position");
      }
      const saved = readMagnet(magnet);
      if (source.baseAngle && data.magnetAngleReference !== magnetAngleReference) saved.angle = 0;
      result.magnets[index] = saved;
    });
  }
  // Earlier exports described the lower holes without editable coordinates.
  if (Array.isArray(data.fixedMagnets)) {
    for (let index = legCount; index < magnetFeatures.length; index++) {
      const {side, position} = magnetFeatures[index];
      const saved = data.fixedMagnets.find(magnet => magnet.side === side && magnet.position === position);
      if (!saved || (saved.x === undefined && saved.y === undefined)) continue;
      result.magnets[index] = readMagnet(saved);
    }
  }
  magnetFeatures.forEach(({side}, index) => {
    if (side === "right") setMagnetRotation(result.magnets, index, result.magnets[index].angle);
  });
  alignLowerMagnetY(result.magnets);
  if (data.rings !== undefined) {
    const {visible, outerDiameter, innerDiameter, centers} = data.rings;
    if (typeof visible !== "boolean" || !Array.isArray(centers) || centers.length !== ringSources.length ||
      !(outerDiameter > innerDiameter)) throw new Error("Invalid MagSafe ring layout");
    result.rings = {
      visible,
      outerDiameter: readNumber("ring-outer", outerDiameter),
      innerDiameter: readNumber("ring-inner", innerDiameter),
      centers: alignRingCenters(centers.map(({side, x, y}, index) => {
        if (side !== ringSources[index].side) throw new Error("Invalid MagSafe ring side");
        return {side, x: readNumber("leg-x", x), y: readNumber("leg-y", y)};
      })),
    };
  }
  if (data.bumpers !== undefined) {
    const {visible, centers, chamferRun: savedRun} = data.bumpers;
    if (typeof visible !== "boolean" || !Array.isArray(centers) ||
        ![bumperFaces.length, bumperSlots.length].includes(centers.length)) {
      throw new Error("Invalid bumper layout");
    }
    const perSide = centers.length / bumperFaces.length;
    const restored = bumperFaces.flatMap(face => {
      const saved = centers.filter(center => center.side === face.side).map(({x, y}) => {
        const savedY = readNumber("leg-y", y);
        const centerY = savedRun === chamferRun ? savedY : (face.start + face.farEdge) / 2;
        return bumperPosition(face, readNumber("leg-x", x), centerY);
      });
      if (saved.length !== perSide) throw new Error("Invalid bumper side");
      if (perSide === 1) {
        const middle = (face.minX + face.maxX) / 2;
        const formerDefault = bumperPosition(face, middle, (face.start + face.farEdge) / 2);
        if (saved[0].x === formerDefault.x && saved[0].y === formerDefault.y) {
          return [defaultBumper(face, 1), defaultBumper(face, 2)];
        }
        const leftOfCenter = saved[0].x < middle;
        saved.push(defaultBumper(face, leftOfCenter ? 2 : 1));
      }
      saved.sort((a, b) => a.x - b.x);
      if (saved[1].x - saved[0].x < bumperCenterSpacing - .00001) throw new Error("Bumper pockets overlap");
      return saved;
    });
    result.bumpers = {visible, centers: alignBumperPairs(restored)};
  }
  for (const [id, field] of Object.entries(fields)) {
    if (field.foot) {
      result.foot[field.key] = readNumber(id, (data.foot ?? defaultFoot)[field.key]);
    } else if (Object.hasOwn(defaultSettings, field.key)) {
      result[field.key] = readNumber(id, data.settings?.[field.key]);
    }
  }
  return result;
}

function restoreState() {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved) return checkedState(JSON.parse(saved));
  } catch {
    // The editor also runs in browser contexts without local storage.
  }
  return freshState();
}

let state = restoreState();

function layoutFile() {
  const cut = pocketDimensions();
  const magnets = state.magnets.map(({x, y, angle}, index) => {
    const {side, position, diameter, seatDepth, depth} = magnetFeatures[index];
    const {origin, signs} = cases[side];
    const contour = profile => magnetContour(index, profile).map(point => point.map(value => round(value, 10000)));
    return {side, position, x, y, angle, diameter, seatDepth, depth, ring: contour("ring"), notch: contour("notch"),
      stlCenterXY: [round((y + origin[1]) * signs[1], 10000), round((x + origin[0]) * signs[0], 10000)],
      ...(index >= legCount ? {center: [x, y]} : {})};
  });
  return {
    version: 1,
    units: "mm",
    model: monaSource,
    caseVariant: {
      leftFloorExtension: cases.left.floorExtension,
      leftStl: cases.left.editedSource,
      thumbBaseReinforcement: Object.fromEntries(Object.entries(thumbBases).map(([side, {strip}]) => [side, strip])),
    },
    coordinateSystem: "Underside view. X right, Y down from the case outline bounding box. Leg angles are clockwise from the down-pointing vertical axis. Magnet angles are clockwise from their default slot direction, which is straight down for the two upper inner holes. The STL leg angle follows the same direction along the leg.",
    magnetAngleReference,
    foot: {...state.foot},
    cut,
    settings: Object.fromEntries(Object.keys(defaultSettings).map(key => [key, state[key]])),
    legs: state.legs.map((_, index) => {
      const leg = legPlacement(index);
      const {origin, signs} = cases[leg.side];
      const [projectedX, projectedY] = [leg.x + origin[0], leg.y + origin[1]];
      return {
        ...leg,
        y: round(leg.y, 10000),
        stlCenterXY: [round(projectedY * signs[1], 10000), round(projectedX * signs[0], 10000)],
        stlAngleFromPositiveX: normalizeAngle(leg.side === "right" ? leg.angle : 180 + leg.angle),
      };
    }),
    footContact: {...state.footContact, referenceY: state.y, baseAngles: state.legs.map(leg => leg.angle)},
    magnets: magnets.slice(0, legCount),
    fixedMagnets: magnets.slice(legCount),
    bumpers: {
      visible: state.bumpers.visible,
      diameter: bumperDiameter,
      pocketDepth: bumperPocketDepth,
      faceWidth: chamferFaceWidth,
      chamferRun,
      centers: state.bumpers.centers.map(({side, x, y}, index) => {
        const {face, slot} = bumperSlots[index];
        const rise = y - face.start;
        return {side, slot, x, y, distanceAlongFace: round(rise * Math.SQRT2)};
      }),
    },
    rings: {...state.rings, centers: state.rings.centers.map(({side, x, y}) => {
      const {origin, signs} = cases[side];
      return {side, x, y, stlCenterXY: [round((y + origin[1]) * signs[1], 10000),
        round((x + origin[0]) * signs[0], 10000)]};
    })},
  };
}

function persist() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(layoutFile()));
  } catch {
    // Explicit JSON export remains available.
  }
}

function edges(ring) {
  return ring.map((point, index) => [point, ring[(index + 1) % ring.length]]);
}

function bounds(ring) {
  return ring.reduce(([x0, y0, x1, y1], [x, y]) =>
    [Math.min(x, x0), Math.min(y, y0), Math.max(x, x1), Math.max(y, y1)],
    [Infinity, Infinity, -Infinity, -Infinity]);
}

function polygon(rings) {
  return {rings, edges: rings.flatMap(edges), bounds: bounds(rings[0])};
}

function boundsOverlap(a, b) {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

function ringContains([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i];
    const [bx, by] = ring[j];
    if ((ay > y) !== (by > y) && x < ax + (y - ay) * (bx - ax) / (by - ay)) inside = !inside;
  }
  return inside;
}

function shapeContains(point, shape) {
  return ringContains(point, shape.rings[0]) &&
    !shape.rings.slice(1).some(ring => ringContains(point, ring));
}

function orient([ax, ay], [bx, by], [cx, cy]) {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function pointSegmentDistance([px, py], [[ax, ay], [bx, by]]) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared ? clamp(((px - ax) * dx + (py - ay) * dy) / lengthSquared, 0, 1) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function segmentDistance(first, second) {
  const [a, b] = first;
  const [c, d] = second;
  if (orient(a, b, c) * orient(a, b, d) < 0 && orient(c, d, a) * orient(c, d, b) < 0) return 0;
  return Math.min(pointSegmentDistance(a, second), pointSegmentDistance(b, second),
    pointSegmentDistance(c, first), pointSegmentDistance(d, first));
}

function borderDistance(a, b) {
  let minimum = Infinity;
  for (const first of a.edges) {
    for (const second of b.edges) {
      minimum = Math.min(minimum, segmentDistance(first, second));
      if (minimum < 0.000001) return 0;
    }
  }
  return minimum;
}

function shapesOverlap(a, b) {
  if (!boundsOverlap(a.bounds, b.bounds)) return false;
  return a.rings[0].some(point => shapeContains(point, b)) ||
    b.rings[0].some(point => shapeContains(point, a)) || borderDistance(a, b) === 0;
}

function shapeDistance(a, b) {
  return shapesOverlap(a, b) ? 0 : borderDistance(a, b);
}

function rectangle(leg, centerY, width, length) {
  const angle = leg.angle * Math.PI / 180;
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  const ring = [[-width / 2, -length / 2], [width / 2, -length / 2],
    [width / 2, length / 2], [-width / 2, length / 2]].map(([x, y]) =>
    [leg.x + x * cos - y * sin, centerY + x * sin + y * cos]);
  return polygon([ring]);
}

function rightThumbLeg(legs) {
  return legs[0].x > legs[1].x ? 0 : 1;
}

function isThumbLeg(index) {
  const right = rightThumbLeg(state.legs);
  return index === right || index === pairedLegIndices[right];
}

function legName(index) {
  const side = state.legs[index].side === "right" ? "R" : "L";
  return `${side} · ${isThumbLeg(index) ? "안쪽" : "바깥쪽"}`;
}

function footContactOffset(angle) {
  const radians = angle * Math.PI / 180;
  const offset = state.footContact.toeOffset;
  return {x: -offset * Math.sin(radians), y: offset * Math.cos(radians)};
}

function legPlacement(index) {
  const leg = state.legs[index];
  const {enabled, align, thumbAngle} = state.footContact;
  if (!enabled || !isThumbLeg(index)) return {...leg, y: state.y};
  const angle = leg.side === "right" ? thumbAngle : normalizeAngle(-thumbAngle);
  const referenceAngle = state.legs[sameSideLegIndices[index]].angle;
  const correction = align ? footContactOffset(referenceAngle).y - footContactOffset(angle).y : 0;
  return {...leg, angle, y: state.y + correction};
}

function reinforceThumbBase(side, outline) {
  // Join the stock thumb corner directly to the start of the straight lower wall.
  const right = side === "right";
  const findCorner = y => outline.findIndex(([x, pointY]) =>
    (x > mirrorWidth / 2) === right && Math.abs(pointY - y) < 0.002);
  const thumbCorner = findCorner(right ? 26.4193 : 26.4097);
  const lowerWall = findCorner(90.6079);
  const first = Math.min(thumbCorner, lowerWall);
  const last = Math.max(thumbCorner, lowerWall);
  const straight = [outline[first], outline[last]];
  return {
    outline: [...outline.slice(0, first), ...straight, ...outline.slice(last + 1)],
    strip: [...straight, ...outline.slice(first + 1, last).reverse()],
  };
}

const thumbBases = Object.fromEntries(Object.entries(cases).map(([side, model]) =>
  [side, reinforceThumbBase(side, model.outline)]));

const geometry = Object.fromEntries(Object.entries(cases).map(([side, model]) => [side, {
  outer: polygon([thumbBases[side].outline]),
  screws: model.holes.filter(hole => hole.kind === "screw").map(hole => polygon([hole.ring])),
  openings: model.holes.filter(hole => hole.kind === "opening" && !hole.magnet && !hole.fixedMagnet)
    .map(hole => polygon([hole.ring])),
  floor: [...model.floor.map(layer => ({depth: layer.depth, shape: polygon(layer.rings)})),
    // Only the added base layer occupies the area outside the original shell.
    {depth: 0, shape: polygon([thumbBases[side].strip])}],
  unresolved: model.unresolved.map(polygon),
}]));

function pocketDimensions() {
  const {foot} = state;
  return {
    width: round(foot.width + 2 * state.xyFit),
    length: round(foot.length + 2 * state.xyFit),
    depth: round(foot.height + state.zFit),
  };
}

function verticalSlotCorrection(notch) {
  // The two longest straight edges are the parallel rails of the removal slot.
  const rails = edges(notch).map(([[ax, ay], [bx, by]]) => {
    const dx = bx - ax;
    const dy = by - ay;
    return {dx: dx * Math.sign(dy), dy: Math.abs(dy), length: Math.hypot(dx, dy)};
  }).sort((a, b) => b.length - a.length).slice(0, 2);
  const [a, b] = rails;
  return Math.atan2(a.dx + b.dx, a.dy + b.dy) * 180 / Math.PI;
}

function magnetContour(index, profile) {
  const {center, baseAngle, [profile]: contour} = magnetFeatures[index];
  const {x, y, angle} = state.magnets[index];
  const radians = (baseAngle + angle) * Math.PI / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return contour.map(([sx, sy]) => {
    const dx = sx - center[0];
    const dy = sy - center[1];
    return [x + dx * cos - dy * sin, y + dx * sin + dy * cos];
  });
}

function magnetPocket(index) {
  return polygon([magnetContour(index, "ring")]);
}

function inspectPocket(pocket, model, cutDepth, peers, otherFeatures, peerMargin) {
  const edge = borderDistance(pocket, model.outer);
  const outside = edge === 0 || !pocket.rings[0].every(point => shapeContains(point, model.outer));
  const nearest = shapes => Math.min(...shapes.map(shape => shapeDistance(pocket, shape)));
  const screw = nearest(model.screws);
  const opening = nearest(model.openings);
  const neighbor = nearest(peers);
  const cross = nearest(otherFeatures);
  const uncertain = model.unresolved.some(shape => shapesOverlap(pocket, shape));
  const overlaps = model.floor.filter(layer => shapesOverlap(pocket, layer.shape));
  // The small perimeter strip outside the floor projection is the solid rim.
  const depth = Math.min(5, ...overlaps.map(layer => layer.depth));
  const battery = overlaps.some(layer => layer.depth === 1.2);
  const backing = round(depth + state.extension - cutDepth);
  const needed = Math.max(0, round(cutDepth + state.backing - depth));
  const physicalConflict = outside || edge < edgeMargin ||
    Math.min(screw, opening, cross) < featureMargin || neighbor < peerMargin || uncertain;
  return {edge, outside, screw, opening, neighbor, cross, uncertain, depth, battery, backing, needed,
    physicalConflict, blocking: physicalConflict || backing < state.backing};
}

function evaluateLayout() {
  const cut = pocketDimensions();
  const placements = state.legs.map((_, index) => legPlacement(index));
  const legs = placements.map((leg, index) => ({
    side: leg.side, index, shape: rectangle(leg, leg.y, cut.width, cut.length),
  }));
  const magnets = magnetFeatures.map(({side}, index) => ({side, index, shape: magnetPocket(index)}));
  const shapesOnSide = (features, side, exclude) => features
    .filter(item => item.side === side && item.index !== exclude).map(item => item.shape);
  const results = legs.map(({side, shape, index}) => inspectPocket(shape, geometry[side], cut.depth,
    shapesOnSide(legs, side, index), shapesOnSide(magnets, side), edgeMargin));
  const magnetResults = magnets.map(({side, shape, index}) =>
    inspectPocket(shape, geometry[side], magnetFeatures[index].depth,
      shapesOnSide(magnets, side, index), shapesOnSide(legs, side), featureMargin));
  const combined = [...results, ...magnetResults];
  const blocked = combined.filter(result => result.physicalConflict).length;
  const needed = Math.ceil(Math.max(...combined.map(result => result.needed)) * 10 - 0.00001) / 10;
  return {cut, placements, results, magnetResults, blocked, needed};
}

function path(rings) {
  return rings.map(ring => `M${ring.map(point => point.join(",")).join("L")}Z`).join("");
}

function drawCases() {
  const axis = `<path class="mirror-axis" d="M${mirrorAxis} 14 V134"/>`;
  get("fixed-geometry").innerHTML = axis + Object.entries(cases).map(([side, model]) => {
    const {x, y, label} = caseLayout[side];
    const [width] = model.size;
    const candidate = model.floor.filter(layer => layer.depth === 1.2);
    const {outline, strip} = thumbBases[side];
    const regionBounds = bounds(candidate[0].rings[0]);
    const batteryLabelX = (regionBounds[0] + regionBounds[2]) / 2;
    const batteryLabelY = (regionBounds[1] + regionBounds[3]) / 2;
    return `<g transform="translate(${x} ${y})">
      <text class="half-label" x="${width / 2}" y="-3" text-anchor="middle">${label}</text>
      <path class="case" d="${path([outline])}"/>
      <path class="floor-extension thumb-reinforcement" d="${path([strip])}"><title>썸 클러스터 하단 보강</title></path>
      ${model.floorExtension ? `<path class="floor-extension" fill-rule="evenodd" d="${path(model.floorExtension.rings)}"><title>왼쪽 바닥 연장 · 두께 ${model.floorExtension.depth} mm</title></path>` : ""}
      ${model.rim.map(rings => `<path class="case-line" d="${path(rings)}"/>`).join("")}
      ${candidate.map(layer => `<path class="battery-region" fill-rule="evenodd" d="${path(layer.rings)}"/>`).join("")}
      ${model.holes.filter(hole => !hole.magnet && !hole.fixedMagnet)
        .map(hole => `<path class="${hole.kind}-hole" d="${path([hole.ring])}"/>`).join("")}
      <text class="battery-label" x="${batteryLabelX}" y="${batteryLabelY}" text-anchor="middle">배터리 홈 후보</text>
      <path d="M0 0h4 M0 0v4" stroke="#4d6c54" stroke-width=".27" fill="none"/>
      <text class="coordinate" x="3.3" y="-.8">0, 0</text>
      </g>`;
  }).join("") + `<g transform="translate(200 140)">
    <path d="M0 -1.1v2.2 M0 0h20 M20 -1.1v2.2" stroke="#405b48" stroke-width=".38" fill="none"/>
    <text class="coordinate" text-anchor="middle" x="10" y="5">20 mm</text>
  </g>`;
}

function drawLegs(layout) {
  const {cut, placements, results} = layout;
  const order = state.legs.map((_, index) => index).filter(index => index !== selected);
  if (selected < legCount) order.push(selected);
  const guideY = caseLayout.right.y + state.y;
  const guide = state.footContact.enabled ? "" : `<path class="alignment-guide" d="M113 ${guideY} H123"/>`;
  const scale = `${state.foot.width / defaultFoot.width} ${state.foot.length / defaultFoot.length}`;
  get("moving-geometry").innerHTML = guide + order.map(index => {
    const leg = placements[index];
    const base = caseLayout[leg.side];
    const active = index === selected;
    return `<g class="leg-shape${results[index].blocking ? " blocked" : ""}" data-leg="${index}"
      data-active="${active}" transform="translate(${base.x + leg.x} ${base.y + leg.y}) rotate(${leg.angle})">
      <title>${legName(index)} · X ${fixed(leg.x, 1)} · Y ${fixed(leg.y, 1)} mm</title>
      <rect class="pocket-outline" x="${-cut.width / 2}" y="${-cut.length / 2}" width="${cut.width}" height="${cut.length}"/>
      <g transform="scale(${scale})">
        <rect class="leg-body" x="-4.5" y="-25.5" width="9" height="51" rx="1.35"/>
        <path class="leg-seam" d="M-4.2 -17.8h8.4v-6.3q0-1.1-1.2-1.1h-6q-1.2 0-1.2 1.1z"/>
        <rect class="leg-groove" x="-1.7" y="-14.5" width="3.4" height="29" rx="1.2"/>
        <path class="leg-groove" d="M-2.5 20.8h5 M-2.5 22.2h5"/>
      </g>
    </g>`;
  }).join("");
}

function drawFootContacts(placements) {
  const geometry = get("foot-contact-geometry");
  if (!state.footContact.enabled) {
    geometry.innerHTML = "";
    return;
  }
  const points = placements.map((leg, index) => {
    const offset = footContactOffset(leg.angle);
    const base = caseLayout[leg.side];
    return {x: base.x + leg.x + offset.x, y: base.y + leg.y + offset.y, thumb: isThumbLeg(index)};
  });
  geometry.innerHTML = [0, 2].map(index => {
    const [a, b] = points.slice(index, index + 2);
    return `<path class="foot-contact-line" d="M${a.x} ${a.y} L${b.x} ${b.y}"/>`;
  }).join("") + points.map(({x, y, thumb}, index) =>
    `<circle class="foot-contact-point${thumb ? " thumb" : ""}" data-foot-contact="${index}" cx="${x}" cy="${y}" r="1.45"/>
    `).join("");
  const maxDelta = Math.max(Math.abs(points[0].y - points[1].y), Math.abs(points[2].y - points[3].y));
  const right = placements[rightThumbLeg(state.legs)];
  get("foot-contact-result").textContent = `발끝 Y 차이 최대 ${mm(maxDelta)} · 오른쪽 엄지 홈 Y 보정 ${mm(right.y - state.y)}`;
}

function drawMagnets(layout) {
  const pairs = magnetSelected() ? [selectedMagnet(), magnetFeatures[selectedMagnet()].pairedIndex] : [];
  get("magnet-geometry").innerHTML = magnetFeatures.map(({side, row, name}, index) => {
    const {x, y} = caseLayout[side];
    const active = magnetSelected() && selectedMagnet() === index;
    const blocked = layout.magnetResults[index].blocking ? " blocked" : "";
    return `<path class="magnet-pocket${blocked}" data-magnet="${index}" data-active="${active}"
      data-linked="${pairs.includes(index)}" transform="translate(${x} ${y})" d="${path(magnetPocket(index).rings)}">
      <title>${row.label} · ${name} · ${state.magnets[index].angle}°</title></path>`;
  }).join("");
}

function drawRings() {
  const {visible, outerDiameter, innerDiameter, centers} = state.rings;
  const radius = (outerDiameter + innerDiameter) / 4;
  const width = (outerDiameter - innerDiameter) / 2;
  get("ring-geometry").innerHTML = visible ? centers.map(({side, x, y}, index) => {
    const base = caseLayout[side];
    return `<circle class="magsafe-ring" data-ring="${index}" data-active="${selectedRing() === index}"
      cx="${base.x + x}" cy="${base.y + y}" r="${radius}" stroke-width="${width}">
      <title>맥세이프 링 · ${base.label}</title></circle>`;
  }).join("") : "";
}

function drawBumpers() {
  const {visible, centers} = state.bumpers;
  const paired = bumperSelected() ? pairedBumperIndex(selectedBumper()) : -1;
  get("bumper-geometry").innerHTML = visible ? bumperFaces.map(({side, start, farEdge, minX, maxX}, faceIndex) => {
    const {x: offsetX, y: offsetY, label} = caseLayout[side];
    const first = faceIndex * 2;
    return `<g transform="translate(${offsetX} ${offsetY})">
      <rect class="bumper-face" x="${minX}" y="${start}" width="${maxX - minX}" height="${farEdge - start}"/>
      ${centers.slice(first, first + 2).map(({x, y}, index) => `
        <circle class="bumper" data-bumper="${first + index}" data-active="${selectedBumper() === first + index}"
          data-linked="${paired === first + index}" cx="${x}" cy="${y}" r="${bumperRadius}">
          <title>${label} · 범퍼 ${index + 1} · Ø${bumperDiameter} mm · 깊이 ${mm(bumperPocketDepth)}</title>
        </circle>`).join("")}</g>`;
  }).join("") : "";
}

function selectedResult(layout) {
  return magnetSelected() ? layout.magnetResults[selectedMagnet()] : layout.results[selected];
}

function drawSection(layout) {
  if (bumperSelected()) {
    const {face, slot} = bumperSlots[selectedBumper()];
    const {side, start, farEdge, minX, maxX} = face;
    const scale = 8;
    const width = (maxX - minX) * scale;
    const faceWidth = (farEdge - start) * Math.SQRT2;
    const left = (672 - width) / 2;
    const top = 105;
    get("section-title").textContent = "45° 절삭면 · 고무 범퍼";
    get("section-caption").textContent = caseLayout[side].label;
    get("section-note").textContent = `범퍼 홈은 경사면에서 수직으로 ${mm(bumperPocketDepth)} 파이고 바닥은 평평합니다. 위치는 바닥 배치에서 조절할 수 있습니다.`;
    get("section-drawing").innerHTML = `<rect class="bumper-face" x="${left}" y="${top}"
      width="${width}" height="${faceWidth * scale}"/>
      ${state.bumpers.centers.filter(center => center.side === side).map(({x, y}, index) => `
        <circle class="bumper" data-active="${slot === index + 1}" cx="${left + (x - minX) * scale}"
          cy="${top + (y - start) * Math.SQRT2 * scale}" r="${bumperRadius * scale}"/>`).join("")}
      <text x="336" y="256" text-anchor="middle" fill="#344e3d" font-size="16" font-family="system-ui, sans-serif">
        절삭면 폭 ${mm(faceWidth)} · 범퍼 Ø${bumperDiameter} mm</text>`;
    return;
  }
  if (ringSelected()) {
    const {outerDiameter, innerDiameter, centers} = state.rings;
    const scale = 210 / outerDiameter;
    const radius = (outerDiameter + innerDiameter) / 4 * scale;
    const width = (outerDiameter - innerDiameter) / 2 * scale;
    get("section-title").textContent = "맥세이프 링 치수";
    get("section-caption").textContent = caseLayout[centers[selectedRing()].side].label;
    get("section-note").textContent = "바닥 배치에서 한쪽 링을 움직이면 반대쪽 링이 대칭으로 따라갑니다.";
    get("section-drawing").innerHTML = `<circle cx="336" cy="140" r="${radius}" fill="none" stroke="#37858d"
      stroke-opacity=".6" stroke-width="${width}"/>
      <text x="336" y="276" text-anchor="middle" fill="#344e3d" font-size="16" font-family="system-ui, sans-serif">
        외경 ${mm(outerDiameter)} · 내경 ${mm(innerDiameter)}</text>`;
    return;
  }
  const result = selectedResult(layout);
  const magnet = magnetSelected() ? magnetFeatures[selectedMagnet()] : null;
  const cut = magnet ? {width: bounds(magnet.ring)[2] - bounds(magnet.ring)[0], depth: magnet.depth} : layout.cut;
  const {foot} = state;
  const originalFloorToExterior = result.depth + state.extension;
  const intrusion = Math.max(0, cut.depth - originalFloorToExterior);
  const scale = Math.min(19, 168 / (originalFloorToExterior + intrusion));
  const floorY = 80 + intrusion * scale;
  const oldBase = floorY + result.depth * scale;
  const base = oldBase + state.extension * scale;
  const pocketTop = base - cut.depth * scale;
  const footTop = base - foot.height * scale;
  const widthScale = Math.min(12, 224 / cut.width);
  const halfWidth = cut.width * widthScale / 2;
  const footWidth = foot.width * widthScale;
  const left = 331 - halfWidth;
  const right = 331 + halfWidth;
  const slotTop = Math.max(floorY, pocketTop);
  const roofColor = result.backing < state.backing ? "#a33e27" : "#315e28";
  const cutState = result.backing < 0 ? "기존 내부 바닥 침범" : `남는 바닥 ${mm(result.backing)}`;
  get("section-title").textContent = magnet ? `${magnet.row.label} 단면` : "레그 홈 단면";
  get("section-caption").textContent = `${magnet?.name ?? legName(selected)} · 홈 바닥이 가장 얇아지는 위치의 개념 단면`;
  get("section-note").textContent = magnet
    ? `원형 홈 Ø${mm(magnet.diameter)} · 자석 받침 깊이 ${mm(magnet.seatDepth)} · 탈거 홈 깊이 ${mm(magnet.depth)}. 단면은 가장 깊은 구간을 기준으로 표시합니다.`
    : "홈 깊이는 접었을 때 레그 높이와 접착·조립 여유의 합입니다. 케이스를 아래로 늘려 기존 내부 바닥 높이를 유지하는 설계 기준입니다.";
  get("section-drawing").innerHTML = `
    <defs><pattern id="section-grid" width="18" height="18" patternUnits="userSpaceOnUse"><path d="M18 0H0V18" stroke="#d9e4d5" fill="none"/></pattern></defs>
    <rect width="672" height="340" fill="url(#section-grid)"/>
    <g fill="#344e3d" font-size="13" font-family="system-ui, sans-serif">
      <path d="M 136 ${floorY} H 526 V ${base} H ${right} V ${slotTop} H ${left} V ${base} H 136 Z"
        fill="#c8d9c7" stroke="#315342" stroke-width="1.6"/>
      ${result.battery ? `<rect x="${left - 25}" y="${floorY - 28}" width="${2 * halfWidth + 50}" height="28" fill="#f3e8c8" stroke="#96691f" stroke-dasharray="5 4"/>
      <text x="331" y="${floorY - 10}" text-anchor="middle" fill="#6f4d16">배터리 홈 후보</text>` : ""}
      ${magnet ? "" : `<rect x="${331 - footWidth / 2}" y="${footTop}" width="${footWidth}" height="${foot.height * scale}" rx="3" fill="#d9eea1" stroke="#52732b" stroke-width="1.4"/>`}
      <path d="M96 ${oldBase} H${left - 9} M${right + 9} ${oldBase} H575" stroke="#65836d" stroke-dasharray="5 4" fill="none"/>
      <path d="M${left} ${pocketTop} H${right}" stroke="${roofColor}" stroke-dasharray="4 3"/>
      <text x="135" y="${floorY - 10}">${result.depth === 0 ? "하단 보강 윗면" : "기존 내부 바닥"}</text>
      <text x="134" y="${base + 24}">새 바깥면</text>
      <text x="331" y="${base + 24}" text-anchor="middle">홈 깊이 ${mm(cut.depth)}</text>
      <text x="537" y="${base + 24}" text-anchor="end">증가 ${mm(state.extension)}</text>
      <text x="331" y="${base + 52}" text-anchor="middle" fill="${roofColor}" font-size="16" font-weight="750">${cutState}</text>
    </g>`;
}

function drawTotem() {
  const [x, y] = totem.sliceSize;
  const svg = get("totem-drawing");
  svg.setAttribute("viewBox", `-8 -8 ${x + 16} ${y + 16}`);
  svg.innerHTML = `<path d="${path(totem.rings)}" fill="#cad9c9" fill-rule="evenodd" stroke="#345443" stroke-width=".55"/>`;
  get("totem-size").textContent = `${totem.size.map(value => fixed(value)).join(" × ")} mm`;
}

function drawChecks(layout) {
  const result = selectedResult(layout);
  const magnet = magnetSelected() ? magnetFeatures[selectedMagnet()] : null;
  const distance = (value, margin) => {
    if (value === 0) return "겹침";
    return value < margin ? `${mm(value)} / 최소 ${mm(margin)}` : mm(value);
  };
  const row = (label, value, tone = "") => `<div><dt>${label}</dt><dd class="${tone}">${value}</dd></div>`;
  get("checks").dataset.state = result.blocking ? "attention" : "clear";
  const subject = magnet ? "선택 자석 홈" : "선택 레그";
  get("result-heading").textContent = result.blocking ? `${subject} 조정 필요` : `${subject} · 배치 여유 확보`;
  get("result-rows").innerHTML = [
    ...(magnet ? [row("원형 자석 홈", `Ø${mm(magnet.diameter)}`),
      row("자석 받침 · 탈거 홈 깊이", `${fixed(magnet.seatDepth)} · ${mm(magnet.depth)}`)] : [
      row("홈 가로 × 세로", `${fixed(layout.cut.width)} × ${mm(layout.cut.length)}`)]),
    row("케이스 가장자리", result.outside ? "윤곽 밖" : distance(result.edge, edgeMargin),
      result.outside || result.edge < edgeMargin ? "bad" : ""),
    row("나사 자리", distance(result.screw, featureMargin), result.screw < featureMargin ? "bad" : ""),
    row("기존 홈", distance(result.opening, featureMargin), result.opening < featureMargin ? "bad" : ""),
    row(magnet ? "다른 자석 홈" : "다른 레그",
      distance(result.neighbor, magnet ? featureMargin : edgeMargin),
      result.neighbor < (magnet ? featureMargin : edgeMargin) ? "bad" : ""),
    row(magnet ? "텐팅 레그 홈" : "자석 홈",
      distance(result.cross, featureMargin), result.cross < featureMargin ? "bad" : ""),
    row("배터리 홈 후보", result.battery ? "홈 위에 배치" : "평면 겹침 없음", result.battery ? "warn" : ""),
    row("홈 뒤 최소 두께", result.uncertain ? "STL 바닥 확인 필요" :
      result.backing < 0 ? `내부 침범 ${mm(-result.backing)}` : mm(result.backing),
      result.uncertain || result.backing < state.backing ? "bad" : ""),
  ].join("");
  const height = Math.max(...Object.values(cases).map(model => model.height)) + state.extension;
  const summary = layout.blocked
    ? `위치 조정 ${layout.blocked}개 · 현재 케이스 높이 ${mm(height)}`
    : `공통 증가 필요 ${mm(layout.needed, 1)} · 현재 케이스 높이 ${mm(height)}`;
  get("layout-summary").textContent = summary;
  get("apply-height").disabled = layout.blocked > 0;
}

function render() {
  const magnet = magnetSelected() ? magnetFeatures[selectedMagnet()] : null;
  const ring = ringSelected();
  const bumper = bumperSelected();
  const experiment = state.footContact;
  const target = get("selected-target");
  state.legs.forEach((_, index) => { target.options[index].textContent = `레그 · ${legName(index)}`; });
  target.value = selected;
  get("inspector-heading").textContent = bumper ? "고무 범퍼 위치" :
    ring ? "맥세이프 링 설정" : magnet ? `${magnet.row.label} 설정` : "레그 설정";
  get("target-icon").setAttribute("href", ring || bumper ? "#ring-icon" : "#leg-icon");
  get("position-y-label").textContent = bumper ? "Y · 반대쪽 범퍼와 공통" : ring ? "Y · 두 링 공통" :
    !magnet ? experiment.enabled && experiment.align ? "Y · 접지점 보정 포함" : "Y · 네 레그 공통" :
    selectedMagnet() >= legCount ? "Y · 하단 자석 홈 4개 공통" : "Y · 반대쪽 홈과 공통";
  get("rotation-row").hidden = ring || bumper;
  get("rotation-label").textContent = magnet ? "탈거 홈 회전" :
    experiment.enabled && selected < legCount && isThumbLeg(selected) ? "엄지 레그 대칭 회전" : "회전";
  for (const id of ["leg-spec", "leg-fit"]) get(id).hidden = Boolean(magnet) || ring || bumper;
  for (const id of ["depth-settings", "checks", "layout-summary", "apply-height"]) get(id).hidden = ring || bumper;
  get("ring-settings").hidden = !ring;
  get("ring-toggle").setAttribute("aria-pressed", state.rings.visible);
  get("ring-key").hidden = !state.rings.visible;
  get("bumper-toggle").setAttribute("aria-pressed", state.bumpers.visible);
  get("bumper-key").hidden = !state.bumpers.visible;
  get("foot-contact-toggle").setAttribute("aria-pressed", experiment.enabled);
  get("foot-contact-settings").hidden = !experiment.enabled;
  get("foot-contact-align").checked = experiment.align;
  if (document.activeElement !== get("foot-contact-offset")) get("foot-contact-offset").value = experiment.toeOffset;
  get("reset-magnets").hidden = !magnet;
  if (magnet) get("reset-magnets").textContent = `${magnet.row.label} 초기 위치`;
  get("leg-dimensions").textContent = `${state.foot.width} × ${state.foot.length} × ${state.foot.height} mm`;
  for (const [id, field] of Object.entries(fields)) {
    const input = get(id);
    if (document.activeElement !== input) {
      const isPosition = id === "leg-x" || id === "leg-y";
      const source = isPosition ? activePosition() :
        id === "leg-angle" && selected < legCount ? legPlacement(selected) : fieldTarget(field);
      if (source) input.value = id === "leg-x" || id === "leg-y" ? round(source[field.key]) : source[field.key];
    }
  }
  for (const [id, property] of [["ring-outer", "outerDiameter"], ["ring-inner", "innerDiameter"]]) {
    if (document.activeElement !== get(id)) get(id).value = state.rings[property];
  }
  const layout = evaluateLayout();
  drawRings();
  drawLegs(layout);
  drawFootContacts(layout.placements);
  drawMagnets(layout);
  drawBumpers();
  if (!ring && !bumper) drawChecks(layout);
  if (view === "section") drawSection(layout);
}

function toast(message) {
  const notice = get("notice");
  notice.hidden = false;
  notice.textContent = message;
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => { notice.hidden = true; }, 4200);
}

function applyCamera() {
  const {x, y, width, height} = camera;
  drawing.setAttribute("viewBox", `${x} ${y} ${width} ${height}`);
  const zoom = initialCamera.width / width;
  get("zoom-reset").textContent = `${Math.round(zoom * 100)}%`;
  get("zoom-out").disabled = zoom <= .7 + .001;
  get("zoom-in").disabled = zoom >= 4 - .001;
}

function pointInDrawing(event) {
  return new DOMPoint(event.clientX, event.clientY).matrixTransform(drawing.getScreenCTM().inverse());
}

function zoomBy(multiplier, anchor = {x: camera.x + camera.width / 2, y: camera.y + camera.height / 2}) {
  const latest = clamp(initialCamera.width / camera.width * multiplier, .7, 4);
  const ratio = initialCamera.width / latest / camera.width;
  camera = {
    x: anchor.x - (anchor.x - camera.x) * ratio,
    y: anchor.y - (anchor.y - camera.y) * ratio,
    width: camera.width * ratio,
    height: camera.height * ratio,
  };
  applyCamera();
}

function selectView(next) {
  view = next;
  for (const tab of document.querySelectorAll("[data-view]")) {
    const active = tab.dataset.view === view;
    tab.setAttribute("aria-selected", active);
    tab.tabIndex = active ? 0 : -1;
    get(tab.dataset.view).hidden = !active;
  }
  get("zoom-controls").hidden = view !== "plan";
  if (view === "section") drawSection(evaluateLayout());
}

function selectTarget(index) {
  const count = bumperOffset + state.bumpers.centers.length;
  selected = (index + count) % count;
  if (ringSelected()) {
    state.rings.visible = true;
    persist();
  }
  if (bumperSelected()) {
    state.bumpers.visible = true;
    persist();
  }
  render();
}

function clampMirroredX(x) {
  const min = Number(get("leg-x").min);
  const max = Number(get("leg-x").max);
  return clamp(round(x), Math.max(min, mirrorX(max)), Math.min(max, mirrorX(min)));
}

function symmetricRingCenters(rightX, y) {
  const x = clampMirroredX(rightX);
  const yField = get("leg-y");
  const nextY = clamp(round(y), Number(yField.min), Number(yField.max));
  return [{side: "right", x, y: nextY}, {side: "left", x: mirrorX(x), y: nextY}];
}

function alignRingCenters([right, left]) {
  return symmetricRingCenters((right.x + mirrorX(left.x)) / 2, (right.y + left.y) / 2);
}

function setMirroredLegX(index, x) {
  const nextX = clampMirroredX(x);
  state.legs[index].x = nextX;
  state.legs[pairedLegIndices[index]].x = mirrorX(nextX);
}

function setMagnetPosition(index, x, y) {
  const field = get("leg-y");
  const nextX = clampMirroredX(x);
  const nextY = clamp(round(y), Number(field.min), Number(field.max));
  const pair = magnetFeatures[index].pairedIndex;
  if (index >= legCount) {
    if (round(x) !== round(state.magnets[index].x)) {
      state.magnets[index].x = nextX;
      state.magnets[pair].x = mirrorX(nextX);
    }
    alignLowerMagnetY(state.magnets, nextY);
    return;
  }
  Object.assign(state.magnets[index], {x: nextX, y: nextY});
  Object.assign(state.magnets[pair], {x: mirrorX(nextX), y: nextY});
}

function setMagnetRotation(magnets, index, angle) {
  magnets[index].angle = normalizeAngle(round(angle));
  magnets[magnetFeatures[index].pairedIndex].angle = normalizeAngle(-magnets[index].angle);
}

function setLegPosition(index, x, y) {
  if (round(x) !== state.legs[index].x) setMirroredLegX(index, x);
  const yField = get("leg-y");
  const correction = legPlacement(index).y - state.y;
  state.y = clamp(round(y - correction), Number(yField.min), Number(yField.max));
}

function activePosition() {
  if (bumperSelected()) return state.bumpers.centers[selectedBumper()];
  if (ringSelected()) return state.rings.centers[selectedRing()];
  if (magnetSelected()) return state.magnets[selectedMagnet()];
  return legPlacement(selected);
}

function moveTarget(index, x, y) {
  if (index >= bumperOffset) {
    const bumper = index - bumperOffset;
    const {slot} = bumperSlots[bumper];
    const peer = state.bumpers.centers[slot === 1 ? bumper + 1 : bumper - 1];
    setMirroredBumper(state.bumpers.centers, bumper, x, y, peer);
  } else if (index >= ringOffset) {
    const rightX = index === ringOffset ? x : mirrorX(x);
    state.rings.centers = symmetricRingCenters(rightX, y);
  } else if (index >= legCount) setMagnetPosition(index - legCount, x, y);
  else setLegPosition(index, x, y);
}

drawing.addEventListener("pointerdown", event => {
  if (drag || event.button !== 0) return;
  const item = event.target.closest("[data-leg], [data-magnet], [data-ring], [data-bumper]");
  drawing.focus({preventScroll: true});
  drawing.setPointerCapture(event.pointerId);
  const point = pointInDrawing(event);
  const inverse = drawing.getScreenCTM().inverse();
  if (item) {
    const index = item.hasAttribute("data-bumper") ? Number(item.dataset.bumper) + bumperOffset :
      item.hasAttribute("data-ring") ? Number(item.dataset.ring) + ringOffset :
      item.hasAttribute("data-magnet") ? Number(item.dataset.magnet) + legCount : Number(item.dataset.leg);
    selectTarget(index);
    drag = {id: event.pointerId, point, target: index, origin: {...activePosition()}};
  } else {
    drag = {id: event.pointerId, inverse, point, camera: {...camera}};
  }
  drawing.classList.add("dragging");
});

drawing.addEventListener("pointermove", event => {
  if (drag?.id !== event.pointerId) return;
  const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(
    drag.inverse ?? drawing.getScreenCTM().inverse());
  let dx = point.x - drag.point.x;
  let dy = point.y - drag.point.y;
  if (drag.target === undefined) {
    camera = {...drag.camera, x: drag.camera.x - dx, y: drag.camera.y - dy};
    applyCamera();
    return;
  }
  if (event.shiftKey) {
    if (Math.abs(dx) > Math.abs(dy)) dy = 0;
    else dx = 0;
  }
  moveTarget(drag.target, drag.origin.x + dx, drag.origin.y + dy);
  render();
});

drawing.addEventListener("lostpointercapture", () => {
  drawing.classList.remove("dragging");
  if (drag?.target !== undefined) persist();
  drag = null;
});

drawing.addEventListener("wheel", event => {
  if (drag) return;
  event.preventDefault();
  zoomBy(Math.exp(-event.deltaY * .0017), pointInDrawing(event));
}, {passive: false});

drawing.addEventListener("keydown", event => {
  const delta = {ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0]}[event.key];
  if (!delta) return;
  event.preventDefault();
  const {x, y} = activePosition();
  const step = event.shiftKey ? 1 : .1;
  moveTarget(selected, x + delta[0] * step, y + delta[1] * step);
  render();
  persist();
});

const targetOptions = (offset, title) => `<optgroup label="${title}">` +
  placementNames.map((name, index) => `<option value="${index + offset}">${title} · ${name}</option>`).join("") +
  "</optgroup>";
get("selected-target").innerHTML = targetOptions(0, "레그") + magnetRows
  .map(({label}, index) => targetOptions((index + 1) * legCount, label)).join("");
get("selected-target").insertAdjacentHTML("beforeend", `<optgroup label="맥세이프 링">
  ${ringSources.map(({side}, index) =>
    `<option value="${ringOffset + index}">맥세이프 링 · ${caseLayout[side].label}</option>`).join("")}</optgroup>`);
get("selected-target").insertAdjacentHTML("beforeend", `<optgroup label="고무 범퍼">
  ${bumperSlots.map(({face, slot}, index) =>
    `<option value="${bumperOffset + index}">${caseLayout[face.side].label} · 범퍼 ${slot}</option>`).join("")}</optgroup>`);
get("selected-target").addEventListener("change", event => selectTarget(Number(event.target.value)));
get("previous-target").addEventListener("click", () => selectTarget(selected - 1));
get("next-target").addEventListener("click", () => selectTarget(selected + 1));
get("reset-magnets").addEventListener("click", () => {
  const {row} = magnetFeatures[selectedMagnet()];
  state.magnets = originalMagnetPositions().map((original, index) =>
    magnetFeatures[index].row === row ? {...original, angle: state.magnets[index].angle} : state.magnets[index]);
  render();
  persist();
});
get("ring-toggle").addEventListener("click", () => {
  state.rings.visible = !state.rings.visible;
  if (state.rings.visible) {
    selected = ringOffset;
    if (view !== "plan") selectView("plan");
  } else if (ringSelected()) selected = 0;
  render();
  persist();
});
get("bumper-toggle").addEventListener("click", () => {
  state.bumpers.visible = !state.bumpers.visible;
  if (state.bumpers.visible) {
    selected = bumperOffset;
    if (view !== "plan") selectView("plan");
  } else if (bumperSelected()) selected = 0;
  render();
  persist();
});
get("foot-contact-toggle").addEventListener("click", () => {
  const experiment = state.footContact;
  experiment.enabled = !experiment.enabled;
  if (experiment.enabled) {
    selected = rightThumbLeg(state.legs);
    if (view !== "plan") selectView("plan");
  }
  render();
  persist();
});
get("foot-contact-align").addEventListener("change", event => {
  state.footContact.align = event.target.checked;
  render();
  persist();
});
get("foot-contact-offset").addEventListener("input", event => {
  const input = event.target;
  if (!Number.isFinite(input.valueAsNumber)) return;
  state.footContact.toeOffset = round(clamp(input.valueAsNumber, Number(input.min), Number(input.max)));
  render();
  persist();
});
get("foot-contact-offset").addEventListener("blur", render);
for (const [id, key] of [["ring-outer", "outerDiameter"], ["ring-inner", "innerDiameter"]]) {
  const input = get(id);
  input.addEventListener("input", () => {
    if (!Number.isFinite(input.valueAsNumber)) return;
    const min = key === "outerDiameter" ? Math.max(Number(input.min), state.rings.innerDiameter + .1) : Number(input.min);
    const max = key === "innerDiameter" ? Math.min(Number(input.max), state.rings.outerDiameter - .1) : Number(input.max);
    state.rings[key] = round(clamp(input.valueAsNumber, min, max));
    render();
    persist();
  });
  input.addEventListener("blur", render);
}

function fieldTarget(field) {
  if (field.foot) return state.foot;
  if (field.key === "angle" && magnetSelected()) return state.magnets[selectedMagnet()];
  if (field.leg) return state.legs[selected];
  return state;
}

for (const [id, field] of Object.entries(fields)) {
  const {key} = field;
  const input = get(id);
  input.addEventListener("input", () => {
    if (!Number.isFinite(input.valueAsNumber)) return;
    const value = clamp(input.valueAsNumber, Number(input.min), Number(input.max));
    if ((magnetSelected() || ringSelected() || bumperSelected()) && (key === "x" || key === "y")) {
      const current = activePosition();
      const changed = {...current, [key]: value};
      moveTarget(selected, changed.x, changed.y);
    } else if (key === "angle" && magnetSelected()) {
      setMagnetRotation(state.magnets, selectedMagnet(), value);
    } else if (key === "angle" && selected < legCount && state.footContact.enabled && isThumbLeg(selected)) {
      state.footContact.thumbAngle = normalizeAngle(state.legs[selected].side === "right" ? value : -value);
    } else if (key === "y" && selected < legCount) {
      setLegPosition(selected, state.legs[selected].x, value);
    } else if (key === "x") {
      setMirroredLegX(selected, value);
    } else {
      const source = fieldTarget(field);
      if (source) source[key] = key === "angle" ? normalizeAngle(value) : round(value);
    }
    render();
    persist();
  });
  input.addEventListener("blur", render);
}

const tabs = [...document.querySelectorAll("[data-view]")];
tabs.forEach((tab, index) => {
  tab.addEventListener("click", () => selectView(tab.dataset.view));
  tab.addEventListener("keydown", event => {
    const next = {ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1}[event.key];
    if (next === undefined) return;
    event.preventDefault();
    selectView(tabs[next].dataset.view);
    tabs[next].focus();
  });
});

function replacePlacement(preset) {
  state.y = preset.y;
  state.legs = preset.legs.map(leg => ({...leg}));
  render();
  persist();
}

get("zoom-in").addEventListener("click", () => zoomBy(1.22));
get("zoom-out").addEventListener("click", () => zoomBy(1 / 1.22));
get("zoom-reset").addEventListener("click", () => { camera = {...initialCamera}; applyCamera(); });
get("photo-preset").addEventListener("click", () => replacePlacement(photoPlacement));
get("clear-preset").addEventListener("click", () => replacePlacement(clearPlacement));
get("apply-height").addEventListener("click", () => {
  const layout = evaluateLayout();
  if (layout.blocked) return;
  state.extension = layout.needed;
  render();
  persist();
});
get("reset").addEventListener("click", () => {
  state = freshState();
  selected = 0;
  camera = {...initialCamera};
  applyCamera();
  selectView("plan");
  render();
  persist();
  toast("사진 기준 초기 배치로 돌아갔습니다.");
});
get("save").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(layoutFile(), null, 2) + "\n"], {type: "application/json"});
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "mona2-tenting-layout.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  toast("배치 JSON을 저장했습니다.");
});
get("open-file").addEventListener("click", () => get("import").click());
get("import").addEventListener("change", async event => {
  const input = event.target;
  const file = input.files[0];
  if (!file) return;
  try {
    state = checkedState(JSON.parse(await file.text()));
    render();
    persist();
    toast("배치를 불러왔습니다.");
  } catch {
    toast("이 편집기에서 저장한 배치 JSON을 선택하세요.");
  } finally {
    input.value = "";
  }
});

drawCases();
drawTotem();
applyCamera();
render();
