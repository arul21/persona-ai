import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  defaultGreetingText,
  GreetingController,
  selectGreetingVoice,
  type GreetingSpeechPort,
  type GreetingUtterance,
  type GreetingVoice,
} from '../src/presence/greeting-controller';
import {
  defaultPresenceConfig,
  PresenceStateMachine,
  type PresenceDetection,
} from '../src/presence/presence-machine';
import { stopCameraTracks } from '../src/presence/presence-resource-cleanup';

class FakeSpeech implements GreetingSpeechPort {
  readonly utterances: GreetingUtterance[] = [];
  cancelCount = 0;
  speaking = false;

  constructor(readonly voices: GreetingVoice[] = []) {}

  getVoices(): GreetingVoice[] {
    return this.voices;
  }

  createUtterance(text: string): GreetingUtterance {
    return {
      text,
      lang: '',
      voice: null,
      rate: 0,
      pitch: 0,
      onstart: null,
      onend: null,
      onerror: null,
    };
  }

  speak(utterance: GreetingUtterance): void {
    this.utterances.push(utterance);
    this.speaking = true;
    utterance.onstart?.();
  }

  cancel(): void {
    this.cancelCount += 1;
    this.speaking = false;
  }

  isSpeaking(): boolean {
    return this.speaking;
  }

  finish(): void {
    this.speaking = false;
    this.utterances.at(-1)?.onend?.();
  }
}

const idVoice: GreetingVoice = {
  name: 'Indonesian Voice',
  lang: 'id-ID',
  voiceURI: 'id-local',
  default: false,
  localService: true,
};

function interactionZoneEvent() {
  const config = {
    ...defaultPresenceConfig,
    stableDetectionFrames: 2,
    stableTransitionFrames: 2,
  };
  const machine = new PresenceStateMachine(config);
  const person = (area: number): PresenceDetection => ({
    score: 0.9,
    x: 0,
    y: 0,
    width: Math.sqrt(area) * 1_000,
    height: Math.sqrt(area) * 1_000,
    frameWidth: 1_000,
    frameHeight: 1_000,
  });

  machine.observe(person(0.1), 0);
  machine.observe(person(0.1), 100);
  machine.observe(person(0.25), 200);
  const entered = machine.observe(person(0.25), 300).interactionZoneEvent;
  assert.ok(entered, 'stable interaction-zone entry should emit an event');
  return entered;
}

test('greeting triggers only after stable interaction-zone entry', () => {
  const speech = new FakeSpeech([idVoice]);
  const controller = new GreetingController({
    cooldownMs: 5_000,
    speech,
    now: () => 10_000,
  });
  const event = interactionZoneEvent();

  assert.equal(controller.requestGreeting(event), 'SPOKEN');
  assert.equal(speech.utterances.length, 1);
  assert.equal(speech.utterances[0].text, defaultGreetingText);
  assert.equal(speech.utterances[0].lang, 'id-ID');
  assert.equal(speech.utterances[0].voice, idVoice);
  assert.equal(controller.state.status, 'speaking');
  assert.equal(controller.state.triggerCount, 1);
});

test('a presence session cannot trigger duplicate greetings', () => {
  const speech = new FakeSpeech([idVoice]);
  const controller = new GreetingController({
    cooldownMs: 0,
    speech,
  });
  const event = interactionZoneEvent();

  assert.equal(controller.requestGreeting(event), 'SPOKEN');
  assert.equal(controller.requestGreeting(event), 'DUPLICATE');
  assert.equal(speech.utterances.length, 1);
  assert.equal(controller.state.triggerCount, 1);
});

test('greeting cooldown applies across presence sessions', () => {
  const speech = new FakeSpeech([idVoice]);
  let now = 10_000;
  const controller = new GreetingController({
    cooldownMs: 5_000,
    speech,
    now: () => now,
  });
  const firstEvent = interactionZoneEvent();
  assert.equal(controller.requestGreeting(firstEvent), 'SPOKEN');
  speech.finish();

  now = 14_999;
  const nextEvent = { ...interactionZoneEvent(), presenceSessionId: 2 };
  assert.equal(controller.requestGreeting(nextEvent), 'COOLDOWN');
  now = 15_000;
  assert.equal(controller.requestGreeting(nextEvent), 'SPOKEN');
  assert.equal(speech.utterances.length, 2);
});

test('manual mute suppresses speech and can be toggled back on', () => {
  const speech = new FakeSpeech([idVoice]);
  const controller = new GreetingController({ cooldownMs: 0, speech });
  controller.setMuted(true);
  assert.equal(controller.requestGreeting(interactionZoneEvent()), 'MUTED');
  assert.equal(controller.state.muted, true);
  assert.equal(controller.state.triggerCount, 0);
  assert.equal(speech.utterances.length, 0);

  controller.setMuted(false);
  assert.equal(
    controller.requestGreeting({
      ...interactionZoneEvent(),
      presenceSessionId: 2,
    }),
    'SPOKEN',
  );
});

test('stop, departure, and camera shutdown cancel active greeting audio', () => {
  const speech = new FakeSpeech([idVoice]);
  const controller = new GreetingController({ cooldownMs: 0, speech });
  controller.requestGreeting(interactionZoneEvent());
  controller.stopGreeting();
  assert.equal(speech.cancelCount, 1);
  assert.equal(controller.state.status, 'stopped');

  controller.requestGreeting({
    ...interactionZoneEvent(),
    presenceSessionId: 2,
  });
  controller.handlePresenceLifecycle('PERSON_DEPARTED', true);
  assert.equal(speech.cancelCount, 2);
  assert.equal(controller.state.activeSessionId, null);

  controller.requestGreeting({
    ...interactionZoneEvent(),
    presenceSessionId: 3,
  });
  controller.handlePresenceLifecycle('INTERACTION_ZONE', false);
  assert.equal(speech.cancelCount, 3);
  assert.equal(controller.state.activeSessionId, null);
});

test('manual greeting reset clears deduplication while preserving cooldown', () => {
  const speech = new FakeSpeech([idVoice]);
  const controller = new GreetingController({ cooldownMs: 0, speech });
  const event = interactionZoneEvent();
  assert.equal(controller.requestGreeting(event), 'SPOKEN');
  controller.resetSession();
  assert.equal(controller.requestGreeting(event), 'SPOKEN');
  assert.equal(speech.utterances.length, 2);
});

test('Indonesian voice is preferred; browser default is the fallback', () => {
  const english: GreetingVoice = {
    ...idVoice,
    name: 'Default English',
    lang: 'en-US',
    voiceURI: 'en-default',
    default: true,
  };
  assert.equal(selectGreetingVoice([english, idVoice]).voice, idVoice);
  assert.deepEqual(selectGreetingVoice([english]), {
    voice: english,
    usingFallbackVoice: true,
  });
  assert.deepEqual(selectGreetingVoice([]), {
    voice: null,
    usingFallbackVoice: true,
  });
});

test('camera resource cleanup stops every stream track', () => {
  let stoppedTracks = 0;
  stopCameraTracks({
    getTracks: () => [
      { stop: () => stoppedTracks++ },
      { stop: () => stoppedTracks++ },
    ],
  });
  stopCameraTracks(null);
  assert.equal(stoppedTracks, 2);
});
