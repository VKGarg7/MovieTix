import { v2 as cloudinary } from 'cloudinary';
import AppError from './AppError.js';

const OPENAI_API_URL = 'https://api.openai.com/v1';
const VOICE_AUDIO_FORMATS = {
    'audio/webm': 'webm',
    'audio/mp4': 'mp4',
    'audio/mpeg': 'mp3',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/m4a': 'm4a',
};

export const getVoiceAudioFormat = (contentType) => {
    const mimeType = contentType?.split(';')[0]?.trim().toLowerCase();
    return VOICE_AUDIO_FORMATS[mimeType] ? { mimeType, extension: VOICE_AUDIO_FORMATS[mimeType] } : null;
};

export const uploadVoiceNote = (audioBuffer, mimeType) => {
    const { cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret } = cloudinary.config();
    if (!cloudName || !apiKey || !apiSecret) {
        throw new AppError('Voice-note storage is not configured', 503, 'VOICE_STORAGE_UNAVAILABLE');
    }

    const format = getVoiceAudioFormat(mimeType)?.extension;
    return new Promise((resolve, reject) => {
        const upload = cloudinary.uploader.upload_stream(
            { folder: 'movietix/voice-reviews', resource_type: 'video', type: 'authenticated', format },
            (error, result) => {
                if (error || !result?.secure_url || !result?.public_id) {
                    reject(new AppError('Unable to store the voice note', 502, 'VOICE_STORAGE_FAILED'));
                    return;
                }
                resolve({
                    audioUrl: cloudinary.url(result.public_id, {
                        resource_type: 'video',
                        type: 'authenticated',
                        sign_url: true,
                        secure: true,
                        format,
                    }),
                    audioPublicId: result.public_id,
                });
            }
        );
        upload.end(audioBuffer);
    });
};

export const deleteVoiceNote = async (publicId) => {
    if (!publicId) return;
    await cloudinary.uploader.destroy(publicId, { resource_type: 'video', type: 'authenticated' });
};

const openAiHeaders = () => {
    if (!process.env.OPENAI_API_KEY) {
        throw new AppError('Voice transcription and review moderation are not configured', 503, 'REVIEW_AI_UNAVAILABLE');
    }
    return { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` };
};

export const transcribeVoiceNote = async (audioBuffer, mimeType) => {
    const headers = openAiHeaders();
    const format = getVoiceAudioFormat(mimeType);
    const formData = new FormData();
    formData.append('model', 'whisper-1');
    formData.append('file', new Blob([audioBuffer], { type: format.mimeType }), `voice-note.${format.extension}`);

    const response = await fetch(`${OPENAI_API_URL}/audio/transcriptions`, {
        method: 'POST',
        headers,
        body: formData,
        signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
        throw new AppError('Voice transcription service is unavailable', 502, 'TRANSCRIPTION_FAILED');
    }

    const result = await response.json();
    if (typeof result.text !== 'string' || !result.text.trim()) {
        throw new AppError('Voice transcription returned no text', 502, 'TRANSCRIPTION_EMPTY');
    }
    return result.text.trim();
};

export const moderateReviewText = async (text) => {
    const headers = openAiHeaders();
    const response = await fetch(`${OPENAI_API_URL}/moderations`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'omni-moderation-latest', input: text }),
        signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
        throw new AppError('Review moderation service is unavailable', 502, 'REVIEW_MODERATION_FAILED');
    }

    const result = await response.json();
    if (typeof result.results?.[0]?.flagged !== 'boolean') {
        throw new AppError('Review moderation returned an invalid response', 502, 'REVIEW_MODERATION_FAILED');
    }
    return result.results[0].flagged;
};
