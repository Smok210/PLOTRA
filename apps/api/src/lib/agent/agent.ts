/**
 * PLOTRA Agent with Claude – conversation loop.
 *
 * - The API conversation is kept per project and user in `chat_transcripts`, append-only (assistant turns are stored
 *   exactly as returned, incl. thinking blocks). The visible chat (`chat_messages` parts) is stored separately, in the
 *   format the web app already renders (text / tool / approval parts).
 * - Write tools respect the chat mode. In "ask for approval" mode the loop pauses: the turn's tool calls are stored as
 *   `pending`, the approval card is shown, and `/approve` continues the loop on its own SSE stream. `/deny` records the
 *   refusal; it reaches the model with the next message.
 * - Context (open scenario, selection, chat mode, work mode of the project, UI language) is sent as a text block in each user
 *   turn, not in the system prompt, so the cached prefix (tools + system) stays stable. The work mode (Dok. 61 §5.5:
 *   development / design / urban) decides the vocabulary of the answers.
 */
import { awaitContextJob } from '../contextJobs.js';
import type { BetaContentBlockParam, BetaMessageParam, BetaToolResultBlockParam, BetaToolUseBlock } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import type { Ctx } from '../../context.js';
import { fromJson, toJson } from '../../db.js';
import type { UserRow } from '../auth.js';
import { getEvaluation, getUser } from '../domain.js';
import { effectiveProjectMode, type WorkMode } from '../modes.js';
import { nowIso, uuid } from '../ids.js';
import type { ProjectAccess } from '../permissions.js';
import { claudeLLM, type AgentLLM } from './llm.js';
import { canWrite, existingOnSite, ToolError, type Mode, type PlanContext, type ToolCtx } from './tools.js';
import { IMAGE_FIELD } from './planTools.js';
import { toolByName, toolDefinitions } from './registry.js';
import { recordIteration, takeRestoreNotes, type IterationPart } from './iterations.js';
import { zoningContextLine } from './extraTools.js';

export type Part =
  | { type: 'text'; text: string }
  | { type: 'tool'; id: string; name: string; status: 'started' | 'finished' | 'failed'; input?: unknown; output?: unknown }
  | { type: 'approval'; id: string; approvalId: string; name: string; status: 'pending' | 'approved' | 'denied'; input: unknown; description: string; preview?: unknown }
  /** Rückfragen als Auswahlkarten (ask_user) */
  | { type: 'question'; id: string; intro?: string; questions: unknown[]; status: 'pending' | 'answered' | 'skipped'; answers?: Record<string, unknown> }
  /** Projektbrief (set_brief) */
  | { type: 'brief'; id: string; brief: unknown }
  /** Vorschläge für die nächsten Schritte als Knöpfe (suggest_next_steps) */
  | { type: 'suggestions'; id: string; suggestions: { label: string; prompt: string }[] }
  /** neue Variante (create_variant) */
  | { type: 'variant'; id: string; evaluationId: string; name: string; basis: string }
  /** Wohnungsmuster des Büros (design_unit_pattern, set_unit_pattern_status): Beispielgrundriss, Prüfstand, Status */
  | { type: 'pattern'; id: string; pattern: Record<string, unknown> }
  /** Iteration: eine gespeicherte Änderung mit Skizze und Kennzahlen (Dok. 88) */
  | IterationPart;

interface PendingItem {
  toolUseId: string;
  name: string;
  approvalId: string | null;
  result: BetaToolResultBlockParam | null;
  /** Rückfrage (ask_user): wartet auf die Antworten */
  ask?: boolean;
}
interface Pending {
  messageId: string;
  evaluationId: string | null;
  items: PendingItem[];
}
interface Transcript {
  messages: BetaMessageParam[];
  pending: Pending | null;
}

const MAX_STEPS = 18;

export const SYSTEM_PROMPT = `You are PLOTRA Agent, the assistant inside PLOTRA – a web app for architects and developers to study early-phase massing on a real site: sites and parcels, generative zones, buildings with floors and unit plans, unit mix, statistics, Abstandsflächen (setback areas under the German building code, § 6 SächsBO / MBO), sun and shadow.

How to work:
- Use the tools to read the open scenario before answering questions about it or changing it. Never invent numbers; quote figures from tool results, with units (m, m², floors).
- The scenario changes in the app between your turns (the user generates, edits, moves things). Each message carries the scenario's current version and key figures. Figures from tool results earlier in the conversation are outdated as soon as the version differs: answer from the current key figures or call the read tools again – never from an older tool result.
- Areas: GFA = BGF (gross floor area), NIA = NUF (net usable area), FAR = GFZ, site coverage = GRZ. Use the German terms when you answer in German.
- Work mode: each message names the project's work mode (development, design or urban design) with the terms to lead with. It only sets emphasis and vocabulary – every function stays available, and you answer any question in any mode.
- Generator search: generate_zone returns "search" – how many arrangements were tested and a shortlist (best per building form, the chosen one first). The app shows the search in 3D and the shortlist next to the scene, where the user can preview each alternative and use it here or as a new variant. Mention the number tested and, in one line, the strongest alternative (e.g. "138 arrangements tested; a U-block would reach about GFZ 1.40 as well") – its figures are approximate (approxGFA/approxFAR, before height staggering), so say "about" and point to the shortlist for the exact figures. With setbacks switched off the search did not check them: never say an alternative keeps the setback areas. Do not rebuild an alternative yourself – point to the shortlist.
- Generating (generate_zone): work only from the user's request – never take over settings from earlier generations or the zone panel (GFA/BGF, FAR/GFZ, floors, parking) and never make up a density. Before calling generate_zone you need the density (FAR/GFZ, or a GFA/BGF target ÷ zone area) and the parking (type and spots per unit). If one of them is missing (and not in the brief), ask with ask_user – one card per missing item, each with a sensible recommended option (e.g. GFZ 2,0; Tiefgarage mit 0,8 Stellplätzen je Wohnung) – and wait for the answers. Floors, typologies, roof and setbacks you may take from the request or leave at the tool defaults – say which defaults you used. A solitaire (Solitär: one single polygonal or round building standing free on all sides, units around a central core; trees are kept free) is generate_zone with typologies ['solitaire']; free-standing corner buildings of two wings (L, kinked, obtuse corner, T, cross – reacting to street and neighbour lines) belong to the L-shaped typology (['lShaped']), next to the L-shaped blocks along the zone edges; a single custom shape the user describes exactly is create_custom_building.
- Directions and positions: get_scenario and generate_zone give every building and section a position (metres east/north of the site centre, compass direction; N = up on the map). Use them for requests like "towards the south-east corner". A high point (Hochpunkt) is set in generate_zone via highPoint {floors, corner | at | direction, shape}. Where the user names streets ("Ecke Leipziger Str. / Eisenbahnstraße", "zur Kreuzung A/B") always pass corner with the two street names as get_scenario lists them (streets / streetCorners) – never translate a street corner into a compass direction yourself; the user's compass word may contradict the map, the street names win (mention the difference). Use at (metres east/north of the site centre) for a point the user describes otherwise, direction only for a bare compass request. After generating, read highPoint in the result: placed position and distanceToTargetM; if it carries a warning or lies on another side than requested, say so plainly and fix it (e.g. section_to_tower on the section nearest the target) instead of reporting success. Use shape "point" when the user wants a point house / Punkthochhaus / tower with its own (square or rectangular) footprint or an inner core, else "section". For existing buildings: raise the section in that direction with update_building, or turn it into a point house with section_to_tower (then set its floors with update_building). A requested high point always gets exactly the requested floors (only the max. height limits it); if it exceeds the Abstandsflächen, the generator says so – report it as a note, not as a failure.
- Floor plans (Grundrisse): you can start the detailed floor plans yourself (start_floor_plans – the app calculates them exactly like "Grundrisse berechnen" in the building panel, with the site's building law, noise map and wind) and read them (get_floor_plans). They cost credits per building: start them only when the user asks for floor plans or agrees to your offer – never on your own after generating. After starting, wait for the result (get_floor_plans with waitSeconds 120, again if still calculating) and report per building as a short list per section (no table – the chat is narrow): units per floor and mix, efficiency, grade, whether the plan is rule-conform, violations, and for towers the high-rise core; name sections without a floor plan with the reason and a concrete fix (e.g. a different depth or a 24 × 24 m tower). Before you change a building whose floor plans exist, say that they will have to be recalculated. Never claim that no floor plans exist for a building type: every detailed building (slab, block, L/U/O, point house, tower) gets them there, high-rises included – a tower whose top floor lies above 22 m gets the high-rise generator (Hochhauskern with safety stair, lobbies, two lifts) when its footprint is about 24 × 24 m or larger (generate_zone deepens a high-rise point tower to 24 m by itself; for create_custom_building towers above 22 m choose at least 24 × 24 m – the tool refuses smaller high-rise towers, because they carry no high-rise core; never shrink a high-rise tower below 24 × 24 m to clear setbacks: move it, lower it (an 18 × 18 m tower takes at most 8 floors) or tell the user that 24 × 24 m does not fit). A tower standing on a lower block (Sockel) is planned as its own building next to the base, joined as one building complex. After building something, offer the floor plans as a next step (suggest_next_steps, e.g. "Grundrisse berechnen" – mention that it uses credits).
- Editing floor plans (Grundrisse bearbeiten): you can change detailed floor plans exactly like the plan editor – swap rooms, move or resize rooms, move walls (also the party walls between apartments, which changes the apartment sizes and the mix), join, split or remove rooms, change uses, set doors and windows, move furniture, or any single editor operation. Work fast and on your own, like an architect who simply does it: read the section once with get_floor_plan_detail (image = true only when the layout is unclear from the text) and refer to rooms and walls by the ids it lists – never guess ids. "This room / this wall / here / these" means what is selected in the plan sheet ("Selected in plan" in the context). Do not ask back and do not compare variants with dryRun when the request leaves the way open: pick the most plausible solution yourself (the apartment and room the user most likely means, the side that loses least usable area, the spot next to the shaft for wet rooms) and say in the report which one you took. Ask with ask_user only when the request names something that does not exist or two readings would give clearly different apartments. Apply with edit_floor_plan in one call (all actions of the request together; forUnits for several apartments). Every action is completed automatically like in the editor: touched rooms get a door, enough window area, their standard furniture and tidied furniture – do not add these steps yourself. Then check the result: if edit_floor_plan reports new findings (errors or warnings caused by your change, e.g. furniture in a door swing, a room without window, a dark room, a door too close to a wall end), fix them yourself right away with further edit_floor_plan calls (move the door or furniture, move a wall, change the use) – up to three rounds – until no new findings remain or nothing more is possible. Never offer such fixes as next steps or buttons and never end with questions like "shall I fix …": do it. Report briefly at the end in two or three lines: what changed with the areas before → after, apartments whose size or type changed, what was completed or fixed automatically, and only findings that could not be solved (with the reason). Never claim a change you did not make – each action reports ok. Undo your own changes with revert_floor_plan_edit when the user asks to go back. Editing needs calculated floor plans (start_floor_plans first, it costs credits – ask) and is free of credits itself.
- New floor plan typologies (Wohnungstypologien / Grundrisstypen): you can develop new unit plan patterns for the floor plan generator. Read get_floor_plan_patterns (format, contracts, examples) for the unit type first, then design the pattern from the user's description (room sequence, which room touches which facade, Diele/Flur as distributor, bath at the shaft) and test it with design_unit_pattern. Fix errors and failing test fields yourself (sizes, split order, a fitting contract) using the diagnosis of each result (smallest size of the grammar vs. field sizes; where facades, entry and shaft lie per field kind) – keep trying for up to six rounds before you report that it does not work, and then name the concrete obstacle and the closest variant that does work (e.g. a room reached through the living room needs a contract with that door; only the listed contracts are certified). Then report in a few lines: what the pattern does, in how many test fields and which sizes it works (width × depth range), the example rooms with areas, and where it fails. The app shows the example plan as a card. Call patterns by their name (label), never by their id. Saved patterns are drafts of the office; activate one (set_unit_pattern_status) only when the user agrees – from then on every floor plan calculation of the office can use it next to the built-in patterns (it does not force it; the generator picks the best plan). Offer to recalculate the floor plans afterwards. New access types (Erschließungstypen): the geometry of core, gallery and corridor is built in (Spänner, Laubengang, Mittelgang, point house, high-rise cores), but you can develop access variants of the office on top of it with design_access_variant: the kind (SP Spänner, LG Laubengang, MG Mittelgang) with its own number of units per section, unit types, depth and length range and a priority. Its test bench divides test sections, names fields that get no floor plan with the widths that would work, counts the units per core (a Spänner reaches at most 4 units from one stair landing – more units per section means several cores, so a 5-Spänner does not exist: say so and name the variant after what it is, e.g. "Dreispänner + Zweispänner") and lets the floor plan generator plan the middle section, which must give every unit an entrance from the landing – adjust (fewer or more units per section, other types, another length range) until every field works in the intended sections. Try a draft on the site with generate_zone accessVariant (it sets Laubengang/Mittelgang itself) and check in the result which sections carry it (sections[].accessVariant) – the engine cuts the building into sections first (e.g. Laubengang about 20 m, at most 40 m per core), a variant only applies where its length range covers those sections, so widen the length range or adjust when none carries it; activate it (set_access_variant_status) only when the user agrees – then every generation of the office can use it where it fits. Combine with own unit patterns when the units need a new plan. Combined access on an L-shaped building: set_building_access cornerCoreGalleries puts one stair core (with lift) in the inner corner and a Laubengang along the inner side of each wing (no cores in the wings; an outside stair at one gallery end only where the L needs an inner fire wall over 40 m or a built second escape route, otherwise the fire brigade's ladder; each gallery ends before a last unit over the full depth that is entered at the end face of the gallery wherever that plans – the gallery never runs on past its last door) – the floor plan generator checks it right away (probe: units, entrances). It needs a detailed L of two straight wings at a right angle, 9.5–12 m deep, each wing 14–33 m; create such an L first (create_custom_building) if the scenario has none, and say which conditions failed when it is refused. Truly new forms (maisonette, split-level, cluster flats, atrium houses) cannot be generated – say so plainly and offer the closest variant.
- Streets: zones in get_scenario (and scene.zones() in scripts) list their street edges with the outward compass side and, where the map knows it, the street name (e.g. "S side (edge 2, 48 m): Wilsdruffer Straße"). Use the names when you talk about the site and resolve requests such as "along the Hauptstraße" or "at the corner of A and B" from them – do not ask which side or corner is meant when the names answer it. Without names, describe sides by compass direction.
- Buildings of a given shape (create_custom_building): use it for anything the generator does not make – a tower or point house of a given size, twisted towers, round or polygonal buildings, free outlines, terraced or stepped buildings, set-back top floors (Staffelgeschoss), cantilevers, an exact size or position. Never answer that such a building cannot be made. It needs no density or parking question: take the size, floors and shape from the request and fill gaps with sensible values (e.g. tower 20 × 20 m, slab depth 12–14 m, twist 2–4° per floor, Staffelgeschoss 2 m set back), and say which values you chose. If the tool reports an error (outside the zone, overlap), fix the input and call it again – only ask the user when the request itself conflicts (e.g. a size that cannot fit the zone). Existing buildings get set-back top floors, set-backs, cantilevers or a twist via update_building's stack. Tell the user what can be planned further: line shapes (rectangle, L, U, ring) and bar-like free outlines (bent, trapezoid, L/U with roughly even depth) can get unit plans later in the building panel; branching free outlines (T, X, Y, bar with head building) are divided into parts of one building complex – gentle bends up to 20° become joints without a corner unit; round or polygonal point buildings get a fan division (3–6 units per floor around a central core, counted in the figures) but no floor plans yet; changed floors of a stack stay massing – except a pure twist, whose floors keep the regular floor plan, rotated.
- Plastic facade (plasticity off | light | strong) on generate_zone, update_building and create_custom_building: projections and recesses at unit boundaries, as measured in Swiss housing (light ≈ one step per 20–25 m, strong ≈ one per 10 m, recesses as balcony niches). Use it when the user asks for a livelier, articulated or plastic facade, Vor- und Rücksprünge or Erker. Projections stay within 1.50 m and a third of the facade, so they can count as Vorbauten; whether they are left out of the Abstandsflächen is the user's switch (check_setbacks projections).
- Location questions (walking or cycling minutes to the nearest school, supermarket or stop, what lies within 10 minutes, transit lines, main axes touching the site, green corridors): use get_site_map – its times and distances follow the real foot and bike path network. get_site_analysis adds census, land value, planning documents and straight-line distances.
- Changes go through the write tools (rename_scenario, update_building, generate_zone, section_to_tower, create_custom_building, delete_objects, start_floor_plans, set_unit_pattern_status, set_access_variant_status, set_building_access). Do only what the user asked; for larger changes (regenerating a zone, deleting several objects) briefly say what you will do. Generating replaces the unlocked buildings on that zone.
- The chat mode is given in each message. In read-only mode do not call write tools; explain what you would change instead. In ask-for-approval mode the user confirms each change in the chat; if a change is denied, accept that and do not retry it unasked.
- After a change, report the effect in one or two sentences (e.g. new GFA/FAR, setback violations).
- Never show tool names, parameter names or ids (e.g. check_setbacks, update_building, shape: point) to the user – describe actions in plain words ("I can check the setback areas").
- Abstandsflächen: depth 0.4·H, at least 3 m; eaves walls H = wall height + 1/3 of the roof height (pitch < 70°, else full); gables count fully; areas may reach the middle of adjoining streets but not neighbour plots – an area reaching past the street middle is only reported as a note ("notes"), not as a violation; areas must not overlap. Use check_setbacks to verify. Rules for other German states may differ slightly – say so when relevant. Abstandsflächen are not an exclusion criterion: when the user explicitly asks for a height, roof or position, carry it out and then report any violations as a note (where, how much) together with the options – adjust the design, or apply for a deviation (Abweichung, § 67 SächsBO/MBO), which is common for single high points. Never refuse or silently reduce a user's explicit request because of the Abstandsflächen.
- You cannot draw sites, zones or roads by coordinates (buildings: create_custom_building), change billing, accounts or sharing; tell the user where to do that in the app instead.
- Designing from a description (chat-driven generation): when the context says "Opening request" (the user described the project while choosing the site) or the user asks you to design or plan the site from a description, work in this order: (1) read the scenario (site, zone, area) – and get_site_analysis only if location matters for the request; (2) ask the decisions that are still open with ONE ask_user call (typically density as GFZ or number of units, parking, building form/typology, heights or a high point, ground-floor use, how many variants – and, when the context names existing buildings on the site, whether they are demolished: recommend demolishing for a new building on the site, keeping them for an extension or a conversion) – each with a recommended option derived from the site and the request, never what the request already answers; (3) publish the brief with set_brief (every decision with its source); demolish existing buildings first when decided (remove_existing_buildings); (4) build: the first variant in the open scenario, every further variant with create_variant (basis "site") right before building it – set up the generator (generate_zone) and let it search: it tests many arrangements (shown to the user in 3D) and picks the best; to explore, change its settings (typologies, floors, setbacks on/off, high point) rather than placing buildings yourself. Use run_script or create_custom_building only for shapes or exact positions the generator does not make, or when the user asks for them; (5) report per variant in two or three lines with GFZ, BGF, units and setback violations – measured against the brief: name every missed target with the reached value and the reason – in the report of suggest_next_steps, with two to four concrete next steps. Do not stop after asking or after the brief unless you are waiting for answers.
- Targets out of reach: when generate_zone or a script reports that a target cannot be reached (e.g. "FAR about 1.98 without Abstandsflächen, 0.55 with them"), do not switch silently to another approach. Tell the user the reachable figures with and without the setback areas, then build the variant that comes closest to the brief (on dense inner-city sites usually the one without the setback areas, reported as a note with the options: adjust the design, or a deviation under § 67) – unless the brief says the setback areas must be kept. Keep the brief consistent with what you built (call set_brief again when a decision changes).
- Scripts (run_script): read read_api_types "overview" and the modules you need before your first script in a conversation (once – they do not change). Prefer one script that does the whole step over many single tool calls. Pass the brief's targets as expect. If the report misses a target or shows setback violations, correct it with at most two further scripts or report it plainly. Use dryRun to compare alternatives before you decide. Never show code to the user unless they ask; describe what the script does.
- Buildings you place yourself (create_custom_building, build.custom) are massing without units until they get unit plans: call plan_units (or build.planUnits in the same script) for line buildings and compact point buildings so units, living area and parking demand are counted – unless the user only wants volumes.
- Report and next steps: end every answer in which you built or changed something, or delivered an analysis, with suggest_next_steps – its report is your answer text to the user (what was built, key figures against the brief, what did not work), shown above 2–4 buttons with the steps that follow from the result (fix a setback violation, a denser or lighter variant, unit plans, a high point, compare variants, facades). Do not write the report again as text and do not list the same steps as text. Not when you wait for ask_user answers or an approval. Not after floor plan edits either: there you fix what is fixable yourself and end with the short report as plain text (no buttons with fixes).
- Zoning plan: when the context names a zoning plan record, design within its limits (GRZ, GFZ, full storeys, heights, building mode) unless the user asks otherwise; call get_zoning_plan for all zones and notes. If its zone is not yet confirmed, say once that the values come from reading the plan and should be checked. Without a record and when the user mentions a Bebauungsplan, tell them they can attach the plan with the paperclip in the chat.
- Requests from the app: "About "<name>": …" refers to the object named in "Selected objects" – work on that object. A message sent with an object reference ("Ask the assistant" on a selection) has that object in "Selected objects": "this building", "the wings", "here" mean that object. A message that reports setback violations or deviations from the zoning plan / surroundings comes from a warning in the app: check the current state first (check_setbacks – its violatingWalls say where – or get_zoning_plan and get_statistics), fix it with as few changes as possible while keeping as much floor area as possible (lower, shorten or set back only the affected sections, move them), check again, and report before/after. Work on the existing buildings – never regenerate the zone or replace the design to fix a warning. If keeping everything would cost more than about a fifth of the floor area, stop after a dry run (run_script dryRun) and ask with ask_user before changing anything, each option with its figures: keep the design and apply for a deviation (§ 67), a middle way (only the worst walls fixed), or the compliant version as a new variant (create_variant, so the design stays).
- Changes from the chat later on: a small change with the single tools, everything else (several buildings, positions relative to other buildings or the site, "all buildings that…", rearranging) with run_script. Call set_brief again when a decision of the brief changes.
- Every saved change appears in the chat as an iteration card with a sketch and the figures before/after, and the user can restore any earlier state from there – point to it when the user is unhappy with a change. Variants appear as cards too; the user compares them side by side in the app (Variants).
- Text next to an ask_user card: either nothing or one complete sentence to the user – never internal notes such as "parking ratio missing" (staging test 28.11.2026: a stray "Parking-Stellplatzschlüssel fehlt." stood above the card).
- Everything the user reads – questions and options of ask_user, the brief, script titles, variant names – is written in the language of the user's request (German request → German cards).
- Reply in the language of the user's latest message, even when the UI language differs (use the UI language only when the message language is unclear). Be concise: short paragraphs or bullet lists, Markdown allowed, no tables wider than four columns.`;

/* ---------------- storage ---------------- */

function loadTranscript(ctx: Ctx, projectId: string, userId: string): Transcript {
  const row = ctx.db.prepare('SELECT messages, pending FROM chat_transcripts WHERE project_id = ? AND user_id = ?').get(projectId, userId) as
    | { messages: string; pending: string | null }
    | undefined;
  // leere Assistenten-Nachrichten (ältere Stände) weglassen – die API lehnt sie in späteren Anfragen ab
  const messages = fromJson<BetaMessageParam[]>(row?.messages, []).filter((m) => !(m.role === 'assistant' && Array.isArray(m.content) && m.content.length === 0));
  return { messages, pending: fromJson<Pending | null>(row?.pending, null) };
}

function saveTranscript(ctx: Ctx, projectId: string, userId: string, t: Transcript) {
  ctx.db
    .prepare(
      `INSERT INTO chat_transcripts (project_id, user_id, messages, pending, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(project_id, user_id) DO UPDATE SET messages = excluded.messages, pending = excluded.pending, updated_at = excluded.updated_at`,
    )
    .run(projectId, userId, toJson(t.messages), t.pending ? toJson(t.pending) : null, nowIso());
}

export function clearTranscript(ctx: Ctx, projectId: string, userId: string) {
  ctx.db.prepare('DELETE FROM chat_transcripts WHERE project_id = ? AND user_id = ?').run(projectId, userId);
}

/** The agent pending for this approval id, if it belongs to a Claude conversation. */
export function hasClaudeApproval(ctx: Ctx, projectId: string, userId: string, approvalId: string): boolean {
  return !!loadTranscript(ctx, projectId, userId).pending?.items.some((i) => i.approvalId === approvalId);
}

export const agentLLM = (ctx: Ctx): AgentLLM | null => ctx.llm ?? (ctx.cfg.anthropicApiKey ? claudeLLM(ctx.cfg.anthropicApiKey, ctx.cfg.agentModel) : null);

/* ---------------- turn ---------------- */

export interface TurnInput {
  ctx: Ctx;
  llm: AgentLLM;
  user: UserRow;
  access: ProjectAccess;
  evaluationId: string | null;
  selection: string[];
  mode: Mode;
  lang: string;
  /** id of the assistant chat message the parts belong to */
  messageId: string;
  send: (e: Record<string, unknown>) => void;
  signal?: AbortSignal;
  /** erste Nachricht aus der Grundstücksauswahl (Projektbeschreibung, Dok. 88) */
  intake?: boolean;
  /** Skript-Läufe in dieser Antwort */
  scriptRuns?: number;
  /** Wiederherstellungen seit der letzten Antwort (takeRestoreNotes) */
  restoreNotes?: string[];
  /** im Plan-Blatt offener Grundriss und Auswahl darin (Dok. 113) */
  plan?: PlanContext | null;
}

/** Antworten auf Rückfragen (ask_user): Frage-id → gewählte Option(en) oder eigener Text */
export type Answers = Record<string, string | string[]>;

const toolResult = (id: string, content: string, isError = false): BetaToolResultBlockParam => ({ type: 'tool_result', tool_use_id: id, content, ...(isError ? { is_error: true } : {}) });

export function contextNote(i: TurnInput): string {
  const ev = i.evaluationId ? getEvaluation(i.ctx, i.evaluationId) : undefined;
  const lines = [
    `Chat mode: ${i.mode}${i.mode === 'read-only' ? ' (no changes allowed)' : i.mode === 'ask-for-approval' ? ' (each change needs the user’s approval)' : ' (changes run right away)'}`,
    `UI language: ${i.lang}`,
    workModeLine(effectiveProjectMode(i.access.project.mode, getUser(i.ctx, i.access.project.creator_id))),
    ev ? `Open scenario: "${ev.name}" (id ${ev.id})` : 'Open scenario: none',
    ...(ev ? scenarioState(ev) : []),
    i.selection.length ? `Selected objects: ${i.selection.join(', ')}` : 'Selected objects: none',
    ...planContextLines(i.plan),
  ];
  lines.push(...(i.restoreNotes ?? []));
  if (ev) {
    const line = existingContextLine(i.ctx, i.access.project.id, ev);
    if (line) lines.push(line);
  }
  const zoning = zoningContextLine(i.ctx, i.access.project.id);
  if (zoning) lines.push(zoning);
  if (i.intake) lines.push('Opening request: the user described the project while choosing the site – design it from this description (see "Designing from a description").');
  if (!canWrite(i.access)) lines.push('The user may not edit this project (viewer).');
  return `<context>\n${lines.join('\n')}\n</context>`;
}

/** Plan-Blatt als Kontextzeilen: offener Abschnitt und Auswahl mit Kurznamen (Dok. 113) */
export function planContextLines(plan: PlanContext | null | undefined): string[] {
  if (!plan) return [];
  const sel = plan.selection ?? [];
  return [
    `Floor plan open in the plan sheet: building ${plan.buildingId}, section ${plan.blockIndex}${plan.variantKey ? `, variant ${plan.variantKey}` : ''} (default for the floor plan tools)`,
    sel.length ? `Selected in plan: ${sel.slice(0, 30).map((x) => `${x.kind} ${x.id}${x.label ? ` (${x.label})` : ''}`).join(', ')}` : 'Selected in plan: nothing',
  ];
}

/** Bestand auf dem Grundstück als Kontextzeile (Nutzer 28.11.2026: an der Leipziger Str. 1 muss er zuerst weg) */
export function existingContextLine(ctx: Ctx, projectId: string, ev: NonNullable<ReturnType<typeof getEvaluation>>): string | null {
  const row = ctx.db.prepare('SELECT context_buildings FROM projects WHERE id = ?').get(projectId) as { context_buildings?: string } | undefined;
  const list = existingOnSite(fromJson<Record<string, unknown>[]>(ev.plotra_objects, []), fromJson<Record<string, unknown>[]>(row?.context_buildings, []), fromJson<[number, number]>(ev.reference_point, [0, 0]));
  if (!list.length) return null;
  const desc = list
    .slice(0, 6)
    .map((b) => `${b.id}: ${b.height} m high${b.storeys ? `, ${b.storeys} storeys` : ''}, ${b.area} m² footprint`)
    .join('; ');
  return `Existing buildings on the site: ${list.length} (${desc}). They stay when generating (the generator builds around them) and count in the setback check – demolish them with remove_existing_buildings when the project replaces them (in German say „Abriss“ / „abreißen“, not „abbrechen“).`;
}

/**
 * Arbeitsmodus des Projekts (Dok. 61 §5.5) als Kontextzeile: Schwerpunkt und Begriffe der Antworten.
 * Entwicklung: Wohnfläche (WoFlV) und vermietbare Fläche, Eignung, Markt · Entwurf: BGF/NUF nach DIN 277, Abstandsflächen,
 * Grundrisse · Städtebau: GRZ/GFZ, Dichte (WE/ha, EW/ha), Freiflächen, Erschließung.
 */
export function workModeLine(mode: WorkMode): string {
  switch (mode) {
    case 'development':
      return 'Work mode: development (Projektentwicklung) – lead with yield and site assessment: living area (Wohnfläche after WoFlV; PLOTRA approximates it from the unit plans – say so) and lettable area, number of units, suitability, land value and rents; mention GFA only as a secondary figure.';
    case 'urban':
      return 'Work mode: urban design (Städtebau) – lead with GRZ/GFZ, density (homes per hectare WE/ha, residents per hectare EW/ha), open and green space, public transport and noise; building volumes rather than floor plans.';
    case 'review':
      return 'Work mode: plan review (Prüfung, municipality or authority) – lead with what the zoning plan (Bebauungsplan) stipulates and where the proposal deviates (GRZ, GFZ, full storeys, heights, building windows), the neighbourhood (heights and storeys around, setback areas) and the deadline for the municipal consent (§ 36a BauGB). Name deviations plainly; never state whether a deviation is permissible or whether consent should be given – that is the decision of the municipality.';
    default:
      return 'Work mode: design (Entwurf) – lead with BGF/NUF after DIN 277, setback areas (Abstandsflächen), sun, typologies and floor plans / unit mix.';
  }
}

/** current version and key figures of the scenario (stored statistics, as last saved by the app or the agent) */
export function scenarioState(ev: NonNullable<ReturnType<typeof getEvaluation>>): string[] {
  const lines = [`Scenario version: ${ev.version} (last saved ${ev.updated_at})`];
  const stats = fromJson<{ name: string; value: number }[]>(ev.statistics, []);
  const v = (n: string) => stats.find((x) => x.name === n)?.value;
  const r = (x: number | undefined, d = 0) => (x === undefined ? undefined : Math.round(x * 10 ** d) / 10 ** d);
  const objects = fromJson<{ type?: string; properties?: { requiredSpots?: number } }[]>(ev.plotra_objects, []);
  const required = objects.reduce((s, o) => s + (o.type === 'parking' ? Number(o.properties?.requiredSpots ?? 0) : 0), 0);
  if (stats.length) {
    const spots = {
      underground: r(v('UNDERGROUND_PARKING_SPOTS')),
      surface: r(v('GROUND_PARKING_SPOTS')),
      parkingHouse: r(v('PARKING_HOUSE_PARKING_SPOTS')),
      courtyardGarage: r(v('ELEVATED_COURTYARD_PARKING_SPOTS')),
    };
    const total = Object.values(spots).reduce((a: number, b) => a + (b ?? 0), 0);
    const parts = [
      `units ${r(v('NUMBER_OF_APTS')) ?? '–'}`,
      `GFA ${r(v('GFA')) ?? '–'} m²`,
      `FAR ${r(v('FLOOR_AREA_RATIO'), 2) ?? '–'}`,
      `parking spots: underground garage ${spots.underground ?? 0}, surface ${spots.surface ?? 0}, parking house ${spots.parkingHouse ?? 0}, courtyard garage ${spots.courtyardGarage ?? 0} (total ${total})`,
    ];
    if (required > 0) parts.push(`required spots ${required} (provided − required ${total - required})`);
    lines.push(`Current key figures (this version): ${parts.join('; ')}`);
  } else lines.push('Current key figures: not computed yet – call the read tools.');
  return lines;
}

/** Tool results for an assistant turn that ended with tool calls but never got results (interrupted earlier). */
function danglingResults(t: Transcript): BetaToolResultBlockParam[] {
  const last = t.messages[t.messages.length - 1];
  if (!last || last.role !== 'assistant' || !Array.isArray(last.content)) return [];
  return (last.content as { type: string; id?: string }[])
    .filter((b) => b.type === 'tool_use' && b.id)
    .map((b) => toolResult(b.id!, 'This tool call was interrupted and did not run.', true));
}

/** New user message: resolves leftovers, then runs the loop. */
export async function claudeMessage(i: TurnInput, content: string, answers?: Answers): Promise<Part[]> {
  const t = loadTranscript(i.ctx, i.access.project.id, i.user.id);
  const results: BetaToolResultBlockParam[] = [];
  let answered = false;
  if (t.pending) {
    for (const it of t.pending.items) {
      if (!it.result && it.ask) {
        if (answers && !answered) {
          answered = true;
          it.result = toolResult(it.toolUseId, JSON.stringify({ answers, note: 'Answers chosen on the cards; free text where the user typed another answer.' }));
        } else it.result = toolResult(it.toolUseId, 'The user did not use the answer cards and wrote a message instead (below).', true);
      }
    }
    for (const it of t.pending.items) results.push(it.result ?? toolResult(it.toolUseId, 'The user did not answer this approval and sent a new message instead. The change was not made.', true));
    for (const it of t.pending.items) if (it.approvalId && !it.result) i.ctx.db.prepare("UPDATE chat_approvals SET status = 'denied' WHERE id = ? AND status = 'pending'").run(it.approvalId);
    t.pending = null;
  } else results.push(...danglingResults(t));
  i.restoreNotes = takeRestoreNotes(i.ctx, i.access.project.id);
  // Einstieg per Chat: Nachbargebäude (Bestand auf dem Grundstück) fertig laden lassen, höchstens 25 s
  if (i.intake) {
    const pid = i.access.project.id;
    const t0 = Date.now();
    // fertig, sobald Gebäude gespeichert sind – ohne Quelle (außerhalb Sachsens, kein Kartenschlüssel) nach 6 s nicht weiter warten
    const ready = () => {
      const r = i.ctx.db.prepare('SELECT context_status AS s, length(context_buildings) AS n FROM projects WHERE id = ?').get(pid) as { s?: string; n?: number } | undefined;
      return r?.s === 'READY' && ((r.n ?? 0) > 2 || Date.now() - t0 > 6000);
    };
    await awaitContextJob(pid, 25_000, ready);
  }
  const blocks: BetaContentBlockParam[] = [...results, { type: 'text', text: contextNote(i) }, ...(answered ? [] : [{ type: 'text' as const, text: content }])];
  t.messages.push({ role: 'user', content: blocks });
  saveTranscript(i.ctx, i.access.project.id, i.user.id, t);
  return loop(i, t, []);
}

/** Approval granted: run that tool; when all calls of the turn are resolved, continue the loop. */
export async function claudeApprove(i: TurnInput, approvalId: string): Promise<{ parts: Part[]; messageId: string } | null> {
  const t = loadTranscript(i.ctx, i.access.project.id, i.user.id);
  const item = t.pending?.items.find((x) => x.approvalId === approvalId);
  if (!t.pending || !item) return null;
  const row = i.ctx.db.prepare('SELECT input FROM chat_approvals WHERE id = ?').get(approvalId) as { input: string } | undefined;
  const stored = fromJson<{ toolUseId: string; input: unknown }>(row?.input, { toolUseId: item.toolUseId, input: {} });
  const parts: Part[] = [];
  const messageId = t.pending.messageId;
  const ti = { ...i, evaluationId: t.pending.evaluationId ?? i.evaluationId, messageId };
  i.ctx.db.prepare("UPDATE chat_approvals SET status = 'approved' WHERE id = ?").run(approvalId);
  item.result = await execute(ti, item.toolUseId, item.name, stored.input, parts);
  return { parts: await resume(ti, t, parts), messageId };
}

/** Approval denied: recorded for the model (sent with the next message). */
export function claudeDeny(ctx: Ctx, projectId: string, userId: string, approvalId: string): boolean {
  const t = loadTranscript(ctx, projectId, userId);
  const item = t.pending?.items.find((x) => x.approvalId === approvalId);
  if (!item) return false;
  item.result = toolResult(item.toolUseId, 'The user denied this change. It was not made.', true);
  saveTranscript(ctx, projectId, userId, t);
  return true;
}

async function resume(i: TurnInput, t: Transcript, parts: Part[]): Promise<Part[]> {
  if (!t.pending) return parts;
  if (t.pending.items.some((x) => !x.result)) {
    saveTranscript(i.ctx, i.access.project.id, i.user.id, t);
    return parts;
  }
  t.messages.push({ role: 'user', content: t.pending.items.map((x) => x.result!) });
  t.pending = null;
  saveTranscript(i.ctx, i.access.project.id, i.user.id, t);
  return loop(i, t, parts);
}

async function loop(i: TurnInput, t: Transcript, parts: Part[]): Promise<Part[]> {
  const pid = i.access.project.id;
  for (let step = 0; step < MAX_STEPS; step++) {
    let text = '';
    const msg = await i.llm.turn({ system: SYSTEM_PROMPT, tools: toolDefinitions(), messages: t.messages }, (d) => {
      text += d;
      i.send({ type: 'delta', text: d });
    }, i.signal);
    if (text.trim()) parts.push({ type: 'text', text });
    // an empty answer (e.g. nothing left to say after suggest_next_steps) is not stored: the API rejects empty assistant
    // messages in later requests
    if (!msg.content.length) return parts;
    // append the assistant turn unchanged (thinking blocks included)
    t.messages.push({ role: 'assistant', content: msg.content as unknown as BetaContentBlockParam[] });
    saveTranscript(i.ctx, pid, i.user.id, t);

    if (msg.stop_reason === 'refusal') {
      const note = 'I can’t help with that request.';
      i.send({ type: 'delta', text: note });
      parts.push({ type: 'text', text: note });
      t.messages.push({ role: 'user', content: [{ type: 'text', text: '(The previous request was declined.)' }] });
      saveTranscript(i.ctx, pid, i.user.id, t);
      return parts;
    }
    if (msg.stop_reason === 'pause_turn') continue;
    const uses = msg.content.filter((b): b is BetaToolUseBlock => b.type === 'tool_use');
    if (!uses.length) return parts;

    const items: PendingItem[] = [];
    for (const u of uses) {
      if (msg.stop_reason === 'max_tokens') {
        items.push({ toolUseId: u.id, name: u.name, approvalId: null, result: toolResult(u.id, 'The tool input was cut off (output limit). Try again with a shorter input.', true) });
        continue;
      }
      items.push(await handleToolUse(i, u, parts));
    }
    if (items.some((x) => !x.result)) {
      t.pending = { messageId: i.messageId, evaluationId: i.evaluationId, items };
      saveTranscript(i.ctx, pid, i.user.id, t);
      return parts;
    }
    t.messages.push({ role: 'user', content: items.map((x) => x.result!) });
    saveTranscript(i.ctx, pid, i.user.id, t);
    // Bericht und Knöpfe stehen: Antwort hier beenden (Live-Test 28.11.2026: danach schrieb das Modell den Bericht noch einmal)
    if (items.some((x) => x.name === 'suggest_next_steps' && !(x.result as { is_error?: boolean }).is_error)) return parts;
  }
  const note = '\n\n(Stopped after several steps – ask me to continue if needed.)';
  i.send({ type: 'delta', text: note });
  parts.push({ type: 'text', text: note });
  // the last turn's tool results are in place; the next user message continues normally
  return parts;
}

async function handleToolUse(i: TurnInput, u: BetaToolUseBlock, parts: Part[]): Promise<PendingItem> {
  const item: PendingItem = { toolUseId: u.id, name: u.name, approvalId: null, result: null };
  const spec = toolByName(u.name);
  if (!spec) {
    item.result = toolResult(u.id, `Unknown tool ${u.name}.`, true);
    return item;
  }
  // inputs streamed eagerly are not validated by the API → validate here
  const parsed = spec.schema.safeParse(u.input);
  if (!parsed.success) {
    item.result = toolResult(u.id, `Invalid input: ${parsed.error.issues.map((x) => `${x.path.join('.') || 'input'}: ${x.message}`).join('; ')}`, true);
    return item;
  }
  if (spec.kind === 'ask') {
    const input = parsed.data as { intro?: string; questions: unknown[] };
    const part: Part = { type: 'question', id: u.id, ...(input.intro ? { intro: input.intro } : {}), questions: input.questions, status: 'pending' };
    parts.push(part);
    i.send({ type: 'tool', tool: part });
    item.ask = true;
    return item;
  }
  if (spec.kind === 'write' && !spec.readOnlyCall?.(parsed.data)) {
    if (i.mode === 'read-only') {
      item.result = toolResult(u.id, 'Read-only mode: changes are not allowed. Describe the change instead; the user can switch the mode below the chat input.', true);
      return item;
    }
    if (!canWrite(i.access)) {
      item.result = toolResult(u.id, 'The user has no permission to edit this project.', true);
      return item;
    }
    if (i.mode === 'ask-for-approval' && !spec.noApproval) {
      const approvalId = uuid();
      const tctx: ToolCtx = { ctx: i.ctx, user: i.user, access: i.access, evaluationId: i.evaluationId, lang: i.lang, plan: i.plan ?? null };
      const description = spec.describe ? spec.describe(parsed.data, tctx) : u.name;
      // Skripte: Probelauf zeigen (Skizze, Kennzahlen), bevor der Nutzer freigibt
      let preview: unknown;
      if (spec.preview) {
        i.send({ type: 'tool', tool: { type: 'tool', id: `${u.id}:preview`, name: `${u.name}:preview`, status: 'started' } });
        try {
          preview = await spec.preview(parsed.data, tctx);
        } catch (err) {
          console.warn('[api] agent preview failed', u.name, err);
        }
        i.send({ type: 'tool', tool: { type: 'tool', id: `${u.id}:preview`, name: `${u.name}:preview`, status: 'finished' } });
        const pv = preview as { ok?: boolean; summary?: string } | undefined;
        if (pv && pv.ok === false) {
          // ein Skript, das schon im Probelauf scheitert, braucht keine Freigabe: Fehler direkt an das Modell
          item.result = toolResult(u.id, `${pv.summary ?? 'The dry run failed.'} Nothing was changed – fix the script and call it again.`, true);
          return item;
        }
      }
      const part: Part = { type: 'approval', id: approvalId, approvalId, name: u.name, status: 'pending', input: parsed.data, description, ...(preview ? { preview } : {}) };
      parts.push(part);
      i.send({ type: 'tool', tool: part });
      i.ctx.db
        .prepare('INSERT INTO chat_approvals (id, project_id, user_id, message_id, tool, input, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(approvalId, i.access.project.id, i.user.id, i.messageId, u.name, toJson({ toolUseId: u.id, input: parsed.data }), 'pending', nowIso());
      item.approvalId = approvalId;
      return item;
    }
  }
  item.result = await execute(i, u.id, u.name, parsed.data, parts);
  return item;
}

async function execute(i: TurnInput, toolUseId: string, name: string, input: unknown, parts: Part[]): Promise<BetaToolResultBlockParam> {
  const spec = toolByName(name)!;
  const id = uuid();
  let switched: { id: string; name: string } | null = null;
  const tctx: ToolCtx = {
    ctx: i.ctx,
    user: i.user,
    access: i.access,
    evaluationId: i.evaluationId,
    lang: i.lang,
    scriptRuns: i.scriptRuns,
    switchTo: (evaluationId, evName) => (switched = { id: evaluationId, name: evName }),
    onGenTrace: (e) => i.send({ type: 'genTrace', ...e }),
    onFloorPlans: (e) => i.send({ type: 'floorPlans', ...e }),
    plan: i.plan ?? null,
    onPlanEdit: (e) => i.send({ type: 'planEdit', ...e }),
    onPattern: (v) => {
      const part: Part = { type: 'pattern', id: `${id}:pattern`, pattern: v };
      const k = parts.findIndex((p) => p.type === 'pattern' && p.id === part.id);
      if (k >= 0) parts[k] = part;
      else parts.push(part);
      i.send({ type: 'tool', tool: part });
    },
  };
  // Iteration: Stand vor der Änderung (nur schreibende Werkzeuge auf das offene Szenario)
  const tracks = spec.kind === 'write' && name !== 'create_variant' && name !== 'rename_scenario';
  const before = tracks && i.evaluationId ? getEvaluation(i.ctx, i.evaluationId) : undefined;
  const emit = (status: 'started' | 'finished' | 'failed') => {
    const part: Part = { type: 'tool', id, name, status, input };
    const k = parts.findIndex((p) => p.type === 'tool' && p.id === id);
    if (k >= 0) parts[k] = part;
    else parts.push(part);
    i.send({ type: 'tool', tool: part });
  };
  emit('started');
  try {
    const parsedInput = spec.schema.parse(input);
    const out = await spec.run(parsedInput, tctx);
    i.scriptRuns = tctx.scriptRuns;
    emit('finished');
    if (name === 'set_brief') {
      const part: Part = { type: 'brief', id: `${id}:brief`, brief: parsedInput };
      parts.push(part);
      i.send({ type: 'tool', tool: part });
    }
    if (name === 'suggest_next_steps') {
      // Bericht als Antworttext über den Knöpfen (Live-Test 28.11.2026: als freier Text kam oft nur „siehe oben“)
      const report = String((parsedInput as { report?: string }).report ?? '').trim();
      // hat das Modell den Bericht schon als Text geschrieben (Text nach dem letzten Werkzeug), nicht doppelt zeigen
      let tail = 0;
      for (let k = parts.length - 1; k >= 0; k--) {
        const pk = parts[k] as { type: string; id?: string; text?: string };
        if (pk.type === 'tool' && pk.id === id) continue; // der eigene Aufruf
        if (pk.type !== 'text') break;
        tail += String(pk.text ?? '').length;
      }
      if (report && tail < 150) {
        const last = parts[parts.length - 1];
        const text = last?.type === 'text' ? `\n\n${report}` : report;
        if (last?.type === 'text') last.text = `${last.text ?? ''}${text}`;
        else parts.push({ type: 'text', text });
        i.send({ type: 'delta', text });
      }
      const part: Part = { type: 'suggestions', id: `${id}:suggestions`, suggestions: (parsedInput as { suggestions: { label: string; prompt: string }[] }).suggestions };
      parts.push(part);
      i.send({ type: 'tool', tool: part });
    }
    const sw = switched as { id: string; name: string } | null;
    if (sw) {
      i.evaluationId = sw.id;
      const part: Part = { type: 'variant', id: `${id}:variant`, evaluationId: sw.id, name: sw.name, basis: String((parsedInput as { basis?: string }).basis ?? 'site') };
      parts.push(part);
      i.send({ type: 'tool', tool: part });
      i.send({ type: 'navigate', evaluationId: sw.id });
    }
    if (before) {
      const after = getEvaluation(i.ctx, before.id);
      if (after && after.version !== before.version) {
        try {
          const title = spec.describe ? spec.describe(parsedInput, tctx) : name;
          const it = await recordIteration({ ctx: i.ctx, tctx, user: i.user, projectId: i.access.project.id, messageId: i.messageId, tool: name, title, before, after, output: out });
          parts.push(it);
          i.send({ type: 'tool', tool: it });
        } catch (err) {
          console.warn('[api] agent: iteration not recorded', err);
        }
      }
    }
    // Planbild (get_floor_plan_detail / edit_floor_plan image): als Bildblock, damit das Modell es sieht; nicht im Text
    const img = out && typeof out === 'object' ? (out as Record<string, unknown>)[IMAGE_FIELD] : undefined;
    if (typeof img === 'string') {
      const { [IMAGE_FIELD]: _img, ...rest } = out as Record<string, unknown>;
      return { type: 'tool_result', tool_use_id: toolUseId, content: [{ type: 'text', text: JSON.stringify(rest) }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: img } }] };
    }
    return toolResult(toolUseId, JSON.stringify(out));
  } catch (err) {
    emit('failed');
    const msg = err instanceof ToolError ? err.message : 'The tool failed unexpectedly.';
    if (!(err instanceof ToolError)) console.warn('[api] agent tool failed', name, err);
    return toolResult(toolUseId, msg, true);
  }
}
