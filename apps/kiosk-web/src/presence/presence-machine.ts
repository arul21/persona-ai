export type PresenceState =
  | 'NO_PERSON'
  | 'PERSON_DETECTED'
  | 'APPROACHING'
  | 'INTERACTION_ZONE'
  | 'PERSON_DEPARTED';

export type RelativeProximity =
  | 'UNKNOWN'
  | 'RELATIVE_FAR'
  | 'RELATIVE_APPROACHING'
  | 'RELATIVE_INTERACTION_ZONE';

export type GreetingDecision =
  | 'DISABLED'
  | 'TRIGGERED'
  | 'COOLDOWN'
  | 'ALREADY_TRIGGERED';

export interface PresenceDetection {
  score: number;
  x: number;
  y: number;
  width: number;
  height: number;
  frameWidth: number;
  frameHeight: number;
}

export interface PresenceConfig {
  confidenceThreshold: number;
  stableDetectionFrames: number;
  stableTransitionFrames: number;
  absenceDurationMs: number;
  approachEnterAreaRatio: number;
  approachExitAreaRatio: number;
  interactionEnterAreaRatio: number;
  interactionExitAreaRatio: number;
  greetingCooldownMs: number;
}

export const defaultPresenceConfig: PresenceConfig = {
  confidenceThreshold: 0.55,
  stableDetectionFrames: 3,
  stableTransitionFrames: 3,
  absenceDurationMs: 1_800,
  approachEnterAreaRatio: 0.07,
  approachExitAreaRatio: 0.05,
  interactionEnterAreaRatio: 0.2,
  interactionExitAreaRatio: 0.16,
  greetingCooldownMs: 30_000,
};

export interface PresenceTransition {
  from: PresenceState;
  to: PresenceState;
  at: number;
  presenceSessionId: number | null;
}

export interface InteractionZoneEvent {
  type: 'AVBP_INTERACTION_ZONE_ENTERED';
  presenceSessionId: number;
  occurredAt: number;
  confidence: number;
  relativeAreaRatio: number;
}

export interface PresenceUpdate {
  state: PresenceState;
  proximity: RelativeProximity;
  areaRatio: number | null;
  transition: PresenceTransition | null;
  interactionZoneEvent: InteractionZoneEvent | null;
  presenceSessionId: number | null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function areaRatio(detection: PresenceDetection): number {
  if (detection.frameWidth <= 0 || detection.frameHeight <= 0) return 0;
  return clamp(
    (detection.width * detection.height) /
      (detection.frameWidth * detection.frameHeight),
    0,
    1,
  );
}

function isValidDetection(
  detection: PresenceDetection | null,
  confidenceThreshold: number,
): detection is PresenceDetection {
  return Boolean(
    detection &&
    detection.score >= confidenceThreshold &&
    detection.width > 0 &&
    detection.height > 0 &&
    detection.frameWidth > 0 &&
    detection.frameHeight > 0,
  );
}

export class PresenceStateMachine {
  private currentState: PresenceState = 'NO_PERSON';
  private positiveFrames = 0;
  private candidateState: PresenceState | null = null;
  private candidateFrames = 0;
  private lastSeenAt: number | null = null;
  private nextPresenceSessionId = 1;
  private activePresenceSessionId: number | null = null;
  private lastGreetingAt: number | null = null;
  private greetedPresenceSessionId: number | null = null;

  constructor(private readonly config: PresenceConfig = defaultPresenceConfig) {
    if (
      config.approachExitAreaRatio >= config.approachEnterAreaRatio ||
      config.interactionExitAreaRatio >= config.interactionEnterAreaRatio ||
      config.interactionEnterAreaRatio <= config.approachEnterAreaRatio
    ) {
      throw new Error('Proximity thresholds must include a hysteresis gap.');
    }
  }

  get state(): PresenceState {
    return this.currentState;
  }

  get presenceSessionId(): number | null {
    return this.activePresenceSessionId;
  }

  observe(detection: PresenceDetection | null, now: number): PresenceUpdate {
    const valid = isValidDetection(detection, this.config.confidenceThreshold);
    let transition: PresenceTransition | null = null;
    let interactionZoneEvent: InteractionZoneEvent | null = null;
    let ratio: number | null = null;

    if (valid) {
      ratio = areaRatio(detection);
      this.lastSeenAt = now;

      if (this.activePresenceSessionId === null) {
        this.positiveFrames += 1;
        if (this.positiveFrames >= this.config.stableDetectionFrames) {
          this.activePresenceSessionId = this.nextPresenceSessionId;
          this.nextPresenceSessionId += 1;
          this.positiveFrames = 0;
          transition = this.transitionTo('PERSON_DETECTED', now);
        }
      } else {
        this.positiveFrames = 0;
        const target = this.targetStateForArea(ratio);
        if (target === this.currentState) {
          this.candidateState = null;
          this.candidateFrames = 0;
        } else {
          if (this.candidateState === target) this.candidateFrames += 1;
          else {
            this.candidateState = target;
            this.candidateFrames = 1;
          }

          if (this.candidateFrames >= this.config.stableTransitionFrames) {
            transition = this.transitionTo(target, now);
            if (target === 'INTERACTION_ZONE' && this.activePresenceSessionId) {
              interactionZoneEvent = {
                type: 'AVBP_INTERACTION_ZONE_ENTERED',
                presenceSessionId: this.activePresenceSessionId,
                occurredAt: now,
                confidence: detection.score,
                relativeAreaRatio: ratio,
              };
            }
          }
        }
      }
    } else {
      this.positiveFrames = 0;
      this.candidateState = null;
      this.candidateFrames = 0;

      if (
        this.activePresenceSessionId !== null &&
        this.lastSeenAt !== null &&
        now - this.lastSeenAt >= this.config.absenceDurationMs
      ) {
        transition = this.transitionTo('PERSON_DEPARTED', now);
        this.activePresenceSessionId = null;
      }
    }

    return {
      state: this.currentState,
      proximity: this.proximityForState(this.currentState),
      areaRatio: ratio,
      transition,
      interactionZoneEvent,
      presenceSessionId: this.activePresenceSessionId,
    };
  }

  decideGreeting(
    now: number,
    automaticGreetingEnabled: boolean,
  ): GreetingDecision {
    if (!automaticGreetingEnabled) return 'DISABLED';
    const sessionId = this.activePresenceSessionId;
    if (sessionId === null) return 'DISABLED';
    if (this.greetedPresenceSessionId === sessionId) return 'ALREADY_TRIGGERED';
    if (
      this.lastGreetingAt !== null &&
      now - this.lastGreetingAt < this.config.greetingCooldownMs
    ) {
      return 'COOLDOWN';
    }

    this.lastGreetingAt = now;
    this.greetedPresenceSessionId = sessionId;
    return 'TRIGGERED';
  }

  reset(): PresenceUpdate {
    this.currentState = 'NO_PERSON';
    this.positiveFrames = 0;
    this.candidateState = null;
    this.candidateFrames = 0;
    this.lastSeenAt = null;
    this.activePresenceSessionId = null;
    return {
      state: this.currentState,
      proximity: 'UNKNOWN',
      areaRatio: null,
      transition: null,
      interactionZoneEvent: null,
      presenceSessionId: null,
    };
  }

  private targetStateForArea(ratio: number): PresenceState {
    switch (this.currentState) {
      case 'PERSON_DETECTED':
        if (ratio >= this.config.interactionEnterAreaRatio)
          return 'INTERACTION_ZONE';
        if (ratio >= this.config.approachEnterAreaRatio) return 'APPROACHING';
        return this.currentState;
      case 'APPROACHING':
        if (ratio >= this.config.interactionEnterAreaRatio)
          return 'INTERACTION_ZONE';
        if (ratio < this.config.approachExitAreaRatio) return 'PERSON_DETECTED';
        return this.currentState;
      case 'INTERACTION_ZONE':
        if (ratio < this.config.interactionExitAreaRatio) {
          return ratio >= this.config.approachEnterAreaRatio
            ? 'APPROACHING'
            : 'PERSON_DETECTED';
        }
        return this.currentState;
      default:
        return 'PERSON_DETECTED';
    }
  }

  private transitionTo(
    nextState: PresenceState,
    now: number,
  ): PresenceTransition {
    const from = this.currentState;
    this.currentState = nextState;
    this.candidateState = null;
    this.candidateFrames = 0;
    return {
      from,
      to: nextState,
      at: now,
      presenceSessionId: this.activePresenceSessionId,
    };
  }

  private proximityForState(state: PresenceState): RelativeProximity {
    switch (state) {
      case 'PERSON_DETECTED':
      case 'PERSON_DEPARTED':
        return 'RELATIVE_FAR';
      case 'APPROACHING':
        return 'RELATIVE_APPROACHING';
      case 'INTERACTION_ZONE':
        return 'RELATIVE_INTERACTION_ZONE';
      default:
        return 'UNKNOWN';
    }
  }
}
