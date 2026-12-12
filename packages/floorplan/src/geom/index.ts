export {
  rect, width, height, areaMm2, minSide, maxSide, aspect, intersects, intersection, containsRect, rectEquals, bboxOf,
  translate, expandRect, splitRect, cutSizes, sharedSegment, sharedLength, sideInterval, rectSide, touchedSides,
  guillotineRemainders, rectsUnionArea, overlapsAny,
} from './rect';
export { overlap1D, intersect1D, mergeIntervals, unionLength, subtractIntervals } from './interval';
export {
  polygonArea, ringArea2, ringSignedArea, dedupeRing, removeCollinear, isRectilinear, polygonBBox, polygonEdges,
  pointInPolygon, rectsToPolygon, rectsToPolygons, normalizePolygon, rectToPolygon, polygonCentroid,
} from './polygon';
export { insetRectilinear, maxRectDecomposition, decomposeArms } from './rectilinear';
export { offsetPolygon, clipIntersection, clipUnion, clipDifference, innerRectilinearApprox } from './clip';
export {
  applyD4Point, applyD4Rect, applyD4Side, applyD4Linear, composeT, invertT, canonicalD4, d4ToOrigin, IDENTITY_T,
} from './d4';
export {
  dominantAxisDeg, toLocal, toLocalPoint, toPlanPoint, localFrameOrigin, outwardAzimuth, sector8, normDeg,
} from './frame';
export { snapPolygon, nearestOf, axisPositions } from './grid';
export { partyWallLines, sortLines, wallEndOffsets, fluchtNearMisses, innerJogs, FLUCHT_NEAR, FLUCHT_TOL, JOG_MAX, type WallLine } from './fluchten';
export { swingSector, swingOverlap, swingsCollide, type SwingSector } from './swing';
