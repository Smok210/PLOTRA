import type { Finding, FindingStatus, Id, ParamRef, ProfileView, RuleInput, Severity } from '@/model';

/** Result of one rule check before severity/provenance are attached by report.makeFinding. */
export interface RuleOutcome {
  status: FindingStatus;
  message_de: string;
  elementIds?: Id[];
  measured?: number | string;
  required?: number | string;
  unit?: Finding['unit'];
  idSuffix?: string;
  /**
   * Outcome-level severity cap for DESIGN rules only (ignored for law/funding – options never switch them):
   * a project option (RFC 011, e.g. C-H3 with "Durchgangszimmer vermeiden" off, EV-STORAGE with storage off) or a
   * soft band of a rule with a hard default (B2-ASPECT between maxAspect and maxAspectHard) lowers the severity of
   * this outcome to at most this value. Never raises; a severity raised by the user (ruleOverrides) is kept.
   */
  severityCap?: Severity;
  /** further provenance entries of this outcome, e.g. the data calibration („Kalibrierung SD v3“, AP-3) */
  extraProvenance?: ParamRef[];
}

export type CheckFn = (ri: RuleInput, P: ProfileView) => RuleOutcome[];
