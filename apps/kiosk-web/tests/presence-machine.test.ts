import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cameraErrorMessage,
  cameraStatusFromError,
} from '../src/presence/camera-status';
import {
  PresenceStateMachine,
  defaultPresenceConfig,
  type PresenceConfig,
  type PresenceDetection,
} from '../src/presence/presence-machine';

const config: PresenceConfig = {
  ...defaultPresenceConfig,
  stableDetectionFrames: 2,
  stableTransitionFrames: 2,
  absenceDurationMs: 1_000,
  greetingCooldownMs: 5_000,
};

function person(areaRatio: number, score = 0.9): PresenceDetection {
  const frameWidth = 1_000;
  const frameHeight = 1_000;
  return {
    score,
    x: 0,
    y: 0,
    width: Math.sqrt(areaRatio) * frameWidth,
    height: Math.sqrt(areaRatio) * frameHeight,
    frameWidth,
    frameHeight,
  };
}

test('low confidence and no detection leave the initial state unchanged', () => {
  const machine = new PresenceStateMachine(config);
  assert.equal(machine.observe(null, 0).state, 'NO_PERSON');
  assert.equal(machine.observe(person(0.3, 0.2), 100).state, 'NO_PERSON');
});

test('camera permission and unavailable errors map to explicit UI states', () => {
  const permissionError = Object.assign(new Error('denied'), {
    name: 'NotAllowedError',
  });
  const unavailableError = Object.assign(new Error('missing'), {
    name: 'NotFoundError',
  });
  assert.equal(cameraStatusFromError(permissionError), 'permission-denied');
  assert.match(
    cameraErrorMessage('permission-denied') ?? '',
    /Izin kamera ditolak/,
  );
  assert.equal(cameraStatusFromError(unavailableError), 'unavailable');
  assert.match(
    cameraErrorMessage('unavailable') ?? '',
    /Kamera tidak tersedia/,
  );
});

test('stable detections are required before starting a presence session', () => {
  const machine = new PresenceStateMachine(config);
  assert.equal(machine.observe(person(0.1), 0).state, 'NO_PERSON');
  const update = machine.observe(person(0.1), 200);
  assert.equal(update.state, 'PERSON_DETECTED');
  assert.equal(update.presenceSessionId, 1);
});

test('proximity changes require stable frames and emit a typed zone event', () => {
  const machine = new PresenceStateMachine(config);
  machine.observe(person(0.1), 0);
  machine.observe(person(0.1), 200);
  assert.equal(machine.observe(person(0.1), 400).state, 'PERSON_DETECTED');
  const zoneCandidate = machine.observe(person(0.25), 600);
  assert.equal(zoneCandidate.state, 'PERSON_DETECTED');
  const zoneEntry = machine.observe(person(0.25), 800);
  assert.equal(zoneEntry.state, 'INTERACTION_ZONE');
  assert.deepEqual(
    zoneEntry.interactionZoneEvent?.type,
    'AVBP_INTERACTION_ZONE_ENTERED',
  );
  assert.equal(zoneEntry.proximity, 'RELATIVE_INTERACTION_ZONE');
});

test('hysteresis keeps the interaction state between enter and exit thresholds', () => {
  const machine = new PresenceStateMachine(config);
  machine.observe(person(0.25), 0);
  machine.observe(person(0.25), 100);
  machine.observe(person(0.25), 200);
  machine.observe(person(0.25), 300);
  assert.equal(machine.state, 'INTERACTION_ZONE');

  machine.observe(person(0.18), 400);
  machine.observe(person(0.18), 500);
  assert.equal(machine.state, 'INTERACTION_ZONE');
  machine.observe(person(0.14), 600);
  machine.observe(person(0.14), 700);
  assert.equal(machine.state, 'APPROACHING');
});

test('brief detection loss is tolerated and departure waits for absence duration', () => {
  const machine = new PresenceStateMachine(config);
  machine.observe(person(0.1), 0);
  machine.observe(person(0.1), 100);
  machine.observe(null, 500);
  assert.equal(machine.state, 'PERSON_DETECTED');
  machine.observe(person(0.1), 900);
  assert.equal(machine.state, 'PERSON_DETECTED');
  machine.observe(null, 1_000);
  assert.equal(machine.state, 'PERSON_DETECTED');
  const departed = machine.observe(null, 1_900);
  assert.equal(departed.state, 'PERSON_DEPARTED');
});

test('greeting fires once per presence session and respects cooldown', () => {
  const machine = new PresenceStateMachine(config);
  machine.observe(person(0.1), 0);
  machine.observe(person(0.1), 100);
  assert.equal(machine.decideGreeting(100, false), 'DISABLED');
  assert.equal(machine.decideGreeting(100, true), 'TRIGGERED');
  assert.equal(machine.decideGreeting(101, true), 'ALREADY_TRIGGERED');

  machine.observe(null, 200);
  machine.observe(null, 1_100);
  machine.observe(person(0.1), 1_200);
  machine.observe(person(0.1), 1_300);
  assert.equal(machine.decideGreeting(1_300, true), 'COOLDOWN');
  assert.equal(machine.decideGreeting(6_300, true), 'TRIGGERED');
});

test('manual reset clears presence but preserves greeting cooldown', () => {
  const machine = new PresenceStateMachine(config);
  machine.observe(person(0.1), 0);
  machine.observe(person(0.1), 100);
  assert.equal(machine.decideGreeting(100, true), 'TRIGGERED');
  assert.equal(machine.reset().state, 'NO_PERSON');
  assert.equal(machine.presenceSessionId, null);
  machine.observe(person(0.1), 200);
  machine.observe(person(0.1), 300);
  assert.equal(machine.decideGreeting(300, true), 'COOLDOWN');
});
