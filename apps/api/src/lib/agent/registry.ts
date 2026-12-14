/** Alle Werkzeuge des Agenten: Chat-Werkzeuge (tools.ts) und die der Chat-gesteuerten Generierung (extraTools.ts, Dok. 88). */
import type { BetaTool } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { EXTRA_TOOLS } from './extraTools.js';
import { FLOOR_PLAN_TOOLS } from './floorPlanTools.js';
import { PATTERN_TOOLS } from './patternTools.js';
import { PLAN_EDIT_TOOLS } from './planTools.js';
import { TOOLS, type ToolSpec } from './tools.js';
import { USE_TOOLS } from './useTools.js';

export const ALL_TOOLS: ToolSpec[] = [...TOOLS, ...EXTRA_TOOLS, ...FLOOR_PLAN_TOOLS, ...PLAN_EDIT_TOOLS, ...PATTERN_TOOLS, ...(USE_TOOLS as unknown as ToolSpec[])];
export const toolByName = (name: string) => ALL_TOOLS.find((x) => x.name === name);

/** Tool definitions for the API (stable order → stable cache prefix). */
export const toolDefinitions = (): BetaTool[] =>
  ALL_TOOLS.map((x) => ({ name: x.name, description: x.description, input_schema: x.input_schema, eager_input_streaming: true }));
