import AppError from './AppError.js';

export const MAX_CAPTION_BYTES = 512 * 1024;
const MAX_CAPTION_CUES = 10000;

const parseTimestamp = (value) => {
    const parts = value.replace(',', '.').split(':');
    if (parts.length < 2 || parts.length > 3) return null;

    const secondsParts = parts.pop().split('.');
    if (secondsParts.length !== 2 || !/^\d{2}$/.test(secondsParts[0]) || !/^\d{3}$/.test(secondsParts[1])) {
        return null;
    }

    const seconds = Number(secondsParts[0]);
    const minutesText = parts.pop();
    const hoursText = parts.length ? parts.pop() : '0';
    if (!/^\d{2}$/.test(minutesText) || !/^\d+$/.test(hoursText)) return null;
    const minutes = Number(minutesText);
    const hours = Number(hoursText);
    if (seconds > 59 || !Number.isSafeInteger(minutes) || minutes < 0 || minutes > 59
        || !Number.isSafeInteger(hours) || hours < 0) return null;

    return ((hours * 60 + minutes) * 60 + seconds) * 1000 + Number(secondsParts[1]);
};

const stripCueMarkup = (text) =>
    text.replace(/<[^>]*>/g, '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&nbsp;/g, ' ');

export const parseCaptionTrack = (content, format) => {
    if (typeof content !== 'string' || !content.trim()) {
        throw new AppError('Caption file is empty', 400, 'INVALID_CAPTION_FILE');
    }
    if (Buffer.byteLength(content, 'utf8') > MAX_CAPTION_BYTES) {
        throw new AppError(`Caption file must be at most ${MAX_CAPTION_BYTES / 1024} KB`, 400, 'CAPTION_FILE_TOO_LARGE');
    }
    if (!['srt', 'vtt'].includes(format)) {
        throw new AppError('Caption format must be SRT or WebVTT', 400, 'INVALID_CAPTION_FORMAT');
    }

    const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
    if (format === 'vtt' && !/^WEBVTT(?:[ \t].*)?(?:\n|$)/.test(normalized)) {
        throw new AppError('WebVTT caption files must start with WEBVTT', 400, 'INVALID_CAPTION_FILE');
    }

    const cues = [];
    for (const block of normalized.split(/\n(?:[ \t]*\n)+/)) {
        const lines = block.split('\n');
        const timingIndex = lines.findIndex((line) => line.includes('-->'));
        if (timingIndex === -1) continue;

        const timing = lines[timingIndex].split('-->');
        if (timing.length !== 2) {
            throw new AppError('Caption file contains an invalid cue', 400, 'INVALID_CAPTION_FILE');
        }
        const startTime = parseTimestamp(timing[0]?.trim() || '');
        const endTime = parseTimestamp(timing[1]?.trim().split(/\s+/)[0] || '');
        const text = stripCueMarkup(lines.slice(timingIndex + 1).join('\n').trim());

        if (startTime === null || endTime === null || endTime <= startTime || !text) {
            throw new AppError('Caption file contains an invalid cue', 400, 'INVALID_CAPTION_FILE');
        }
        cues.push({ startTime: startTime / 1000, endTime: endTime / 1000, text });
        if (cues.length > MAX_CAPTION_CUES) {
            throw new AppError(`Caption file cannot contain more than ${MAX_CAPTION_CUES} cues`, 400, 'TOO_MANY_CAPTION_CUES');
        }
    }

    if (cues.length === 0) {
        throw new AppError('Caption file contains no valid cues', 400, 'INVALID_CAPTION_FILE');
    }
    return cues;
};
