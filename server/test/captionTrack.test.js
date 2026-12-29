import { describe, it, expect } from 'vitest';
import { MAX_CAPTION_BYTES, parseCaptionTrack } from '../utils/captionTrack.js';

describe('parseCaptionTrack', () => {
    it('parses SRT cues and strips styling markup', () => {
        const cues = parseCaptionTrack(
            '1\r\n00:00:01,250 --> 00:00:03,000\r\n<i>Hello &amp; welcome</i>\r\n',
            'srt'
        );

        expect(cues).toEqual([{ startTime: 1.25, endTime: 3, text: 'Hello & welcome' }]);
    });

    it('parses WebVTT cues with hour timestamps and multiple blank lines', () => {
        const cues = parseCaptionTrack(
            '\uFEFFWEBVTT\n\n00:01:02.500 --> 01:02:03.000\nWelcome\n\n\n00:02:00.000 --> 00:02:01.000\nAgain',
            'vtt'
        );

        expect(cues).toEqual([
            { startTime: 62.5, endTime: 3723, text: 'Welcome' },
            { startTime: 120, endTime: 121, text: 'Again' },
        ]);
    });

    it('rejects malformed times, empty tracks, unsupported formats, and oversized content', () => {
        expect(() => parseCaptionTrack('WEBVTT\n\n00:NaN:01.000 --> 00:00:02.000\nBad', 'vtt'))
            .toThrow('Caption file contains an invalid cue');
        expect(() => parseCaptionTrack('No cues here', 'srt'))
            .toThrow('Caption file contains no valid cues');
        expect(() => parseCaptionTrack('00:00:01,000 --> 00:00:02,000\nText', 'txt'))
            .toThrow('Caption format must be SRT or WebVTT');
        expect(() => parseCaptionTrack('x'.repeat(MAX_CAPTION_BYTES + 1), 'srt'))
            .toThrow('Caption file must be at most 512 KB');
    });
});
