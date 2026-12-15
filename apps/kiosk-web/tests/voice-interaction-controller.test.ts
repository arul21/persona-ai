import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  VoiceInteractionController,
  type LocalRecognitionPort,
  type RecognitionFactoryResult,
  type RecognitionResultEvent,
} from '../src/voice/voice-interaction-controller';
import {
  type GreetingSpeechPort,
  type GreetingUtterance,
  type GreetingVoice,
} from '../src/presence/greeting-controller';

class FakeRecognition implements LocalRecognitionPort {
  lang = '';
  interimResults = false;
  continuous = true;
  maxAlternatives = 0;
  processLocally = false;
  onstart: (() => void) | null = null;
  onresult: ((event: RecognitionResultEvent) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  startCount = 0;
  stopCount = 0;
  abortCount = 0;

  start(): void {
    this.startCount += 1;
  }

  stop(): void {
    this.stopCount += 1;
  }

  abort(): void {
    this.abortCount += 1;
  }

  begin(): void {
    this.onstart?.();
  }

  result(transcript: string, isFinal: boolean): void {
    this.onresult?.({
      resultIndex: 0,
      results: [{ isFinal, 0: { transcript } }],
    });
  }

  fail(error: string): void {
    this.onerror?.({ error });
  }

  end(): void {
    this.onend?.();
  }
}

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
}

const indonesianVoice: GreetingVoice = {
  name: 'Indonesian Voice',
  lang: 'id-ID',
  voiceURI: 'id-local',
  default: true,
  localService: true,
};

function setup() {
  const recognition = new FakeRecognition();
  const speech = new FakeSpeech([indonesianVoice]);
  const controller = new VoiceInteractionController({
    createRecognition: (): RecognitionFactoryResult => ({ recognition }),
    speech,
  });
  return { controller, recognition, speech };
}

test('recognition starts only on request and is configured for local Indonesian', () => {
  const { controller, recognition } = setup();
  assert.equal(recognition.startCount, 0);
  controller.startListening();
  assert.equal(recognition.startCount, 1);
  assert.equal(recognition.lang, 'id-ID');
  assert.equal(recognition.processLocally, true);
  assert.equal(recognition.interimResults, true);
  assert.equal(controller.state.microphoneActive, false);

  recognition.begin();
  assert.equal(controller.state.state, 'LISTENING');
  assert.equal(controller.state.microphoneActive, true);
  controller.stopListening();
  assert.equal(recognition.stopCount, 1);
  assert.equal(controller.state.microphoneActive, false);
});

test('live and final Indonesian transcripts are displayed and can be taken once', () => {
  const { controller, recognition } = setup();
  controller.startListening();
  recognition.begin();
  recognition.result('Saya ingin tahu jam operasional', false);
  assert.equal(
    controller.state.interimTranscript,
    'Saya ingin tahu jam operasional',
  );
  recognition.result('Saya ingin tahu jam operasional cabang', true);
  assert.equal(
    controller.state.finalTranscript,
    'Saya ingin tahu jam operasional cabang',
  );
  assert.equal(
    controller.takeFinalTranscript(),
    'Saya ingin tahu jam operasional cabang',
  );
  assert.equal(controller.takeFinalTranscript(), null);
  assert.equal(controller.state.transcriptSubmitted, true);
});

test('empty recognition result cannot be submitted', () => {
  const { controller, recognition } = setup();
  controller.startListening();
  recognition.begin();
  recognition.result('   ', true);
  assert.equal(controller.takeFinalTranscript(), null);
  recognition.fail('no-speech');
  assert.equal(controller.state.state, 'ERROR');
  assert.equal(controller.state.errorKind, 'NO_SPEECH');
});

test('permission denial, microphone failure, and network errors are distinct', () => {
  const denied = setup();
  denied.controller.startListening();
  denied.recognition.fail('not-allowed');
  assert.equal(denied.controller.state.errorKind, 'PERMISSION_DENIED');
  assert.equal(denied.controller.state.microphoneActive, false);

  const unavailableMic = setup();
  unavailableMic.controller.startListening();
  unavailableMic.recognition.fail('audio-capture');
  assert.equal(
    unavailableMic.controller.state.errorKind,
    'MICROPHONE_UNAVAILABLE',
  );

  const network = setup();
  network.controller.startListening();
  network.recognition.fail('network');
  assert.equal(network.controller.state.errorKind, 'NETWORK');
});

test('unsupported and non-local recognizers fail closed without starting', () => {
  const unsupported = new VoiceInteractionController({
    createRecognition: () => ({
      recognition: null,
      unavailableReason: 'UNSUPPORTED',
    }),
    speech: null,
  });
  unsupported.startListening();
  assert.equal(unsupported.state.state, 'ERROR');
  assert.equal(unsupported.state.errorKind, 'UNSUPPORTED');
  assert.equal(unsupported.state.speechOutputAvailable, false);

  const localUnavailable = new VoiceInteractionController({
    createRecognition: () => ({
      recognition: null,
      unavailableReason: 'LOCAL_RECOGNITION_UNAVAILABLE',
    }),
    speech: null,
  });
  localUnavailable.startListening();
  assert.equal(
    localUnavailable.state.errorKind,
    'LOCAL_RECOGNITION_UNAVAILABLE',
  );
  assert.match(localUnavailable.state.error ?? '', /tidak dikirim.*cloud/i);
});

test('conversation API failures move the voice interaction to ERROR', () => {
  const { controller } = setup();
  controller.setProcessing(true);
  assert.equal(controller.state.state, 'PROCESSING');
  controller.setConversationError('Layanan sedang mengalami kendala.');
  assert.equal(controller.state.state, 'ERROR');
  assert.equal(controller.state.errorKind, 'CONVERSATION_FAILED');
  controller.setConversationError(null);
  assert.equal(controller.state.state, 'IDLE');
});

test('assistant greeting and responses are spoken in Indonesian', () => {
  const { controller, speech } = setup();
  controller.speakResponse('Halo, saya AVA.', true);
  assert.equal(controller.state.state, 'GREETING');
  assert.equal(speech.utterances[0].text, 'Halo, saya AVA.');
  assert.equal(speech.utterances[0].lang, 'id-ID');
  assert.equal(speech.utterances[0].voice, indonesianVoice);

  speech.utterances[0].onend?.();
  controller.speakResponse('Informasi simulasi cabang.', false);
  assert.equal(controller.state.state, 'SPEAKING');
  assert.equal(speech.utterances.length, 2);
});

test('mute cancels response speech and stop interrupts without muting', () => {
  const { controller, speech } = setup();
  controller.speakResponse('Jawaban AVA.');
  controller.setMuted(true);
  assert.equal(speech.cancelCount, 1);
  assert.equal(controller.state.muted, true);
  controller.speakResponse('Tidak boleh dibacakan.');
  assert.equal(speech.utterances.length, 1);

  controller.setMuted(false);
  controller.speakResponse('Jawaban berikutnya.');
  controller.stopSpeech();
  assert.equal(speech.cancelCount, 2);
  assert.equal(controller.state.state, 'IDLE');
});

test('listening interrupts speech and starting speech prevents overlap', () => {
  const { controller, recognition, speech } = setup();
  controller.speakResponse('Sapaan yang sedang diputar.', true);
  controller.startListening();
  assert.equal(speech.cancelCount, 1);
  assert.equal(recognition.startCount, 1);
  recognition.begin();

  controller.speakResponse('Jawaban baru.');
  assert.equal(recognition.abortCount, 1);
  assert.equal(speech.utterances.length, 2);
  assert.equal(controller.state.state, 'SPEAKING');
});

test('session end and presence departure stop microphone and speech', () => {
  const ending = setup();
  ending.controller.startListening();
  ending.recognition.begin();
  ending.controller.speakResponse('Jawaban yang berjalan.');
  ending.controller.dispose();
  assert.equal(ending.recognition.abortCount, 1);
  assert.equal(ending.speech.cancelCount, 1);

  const departure = setup();
  departure.controller.startListening();
  departure.recognition.begin();
  departure.controller.speakResponse('Sapaan aktif.');
  departure.controller.handlePresenceDeparture();
  assert.equal(departure.recognition.abortCount, 1);
  assert.equal(departure.speech.cancelCount, 1);
  assert.equal(departure.controller.state.state, 'IDLE');
  assert.equal(departure.controller.state.microphoneActive, false);
});
