import { afterEach, describe, expect, it, vi } from 'vitest';
import { moderateReviewText, transcribeVoiceNote } from '../utils/voiceReviewServices.js';

afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

describe('voice review AI services', () => {
    it('sends audio to the transcription API and returns the transcript', async () => {
        vi.stubEnv('OPENAI_API_KEY', 'test-key');
        const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ text: 'A great movie.' })));
        vi.stubGlobal('fetch', fetchMock);

        const transcript = await transcribeVoiceNote(Buffer.from('audio'), 'audio/webm;codecs=opus');

        expect(transcript).toBe('A great movie.');
        expect(fetchMock).toHaveBeenCalledWith(
            'https://api.openai.com/v1/audio/transcriptions',
            expect.objectContaining({
                method: 'POST',
                headers: { Authorization: 'Bearer test-key' },
            })
        );
        expect(fetchMock.mock.calls[0][1].body.get('model')).toBe('whisper-1');
    });

    it('checks review text using the moderation API', async () => {
        vi.stubEnv('OPENAI_API_KEY', 'test-key');
        const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
            results: [{ flagged: true }],
        })));
        vi.stubGlobal('fetch', fetchMock);

        await expect(moderateReviewText('review text')).resolves.toBe(true);
        expect(fetchMock).toHaveBeenCalledWith(
            'https://api.openai.com/v1/moderations',
            expect.objectContaining({
                method: 'POST',
                body: JSON.stringify({ model: 'omni-moderation-latest', input: 'review text' }),
            })
        );
    });
});
