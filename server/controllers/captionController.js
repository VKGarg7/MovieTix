import CaptionSubmission from '../models/CaptionSubmission.js';
import asyncHandler from '../utils/asyncHandler.js';
import AppError from '../utils/AppError.js';
import { userHasWatchedMovie } from './reviewController.js';
import { parseCaptionTrack } from '../utils/captionTrack.js';
import mongoose from 'mongoose';

export const submitCaption = asyncHandler(async (req, res) => {
    const { userId } = req.auth();
    const { movieId, language, fileUrl } = req.body;

    if (!movieId || typeof movieId !== 'string') {
        throw new AppError('movieId is required', 400, 'INVALID_INPUT');
    }
    if (!language || typeof language !== 'string' || !language.trim()) {
        throw new AppError('language is required', 400, 'INVALID_INPUT');
    }
    try {
        new URL(fileUrl);
    } catch {
        throw new AppError('fileUrl must be a valid URL', 400, 'INVALID_INPUT');
    }

    const eligible = await userHasWatchedMovie(userId, movieId);
    if (!eligible) {
        throw new AppError(
            'You can only submit captions for movies you have a completed, paid booking for.',
            403,
            'NOT_ELIGIBLE_TO_SUBMIT'
        );
    }

    let submission;
    try {
        submission = await CaptionSubmission.create({
            movieId, language: language.trim(), contributorId: userId, fileUrl,
        });
    } catch (error) {
        if (error.code === 11000) {
            throw new AppError('You already submitted a caption for this movie in this language.', 409, 'DUPLICATE_SUBMISSION');
        }
        throw error;
    }

    req.log.info({ movieId, language: submission.language, userId }, 'Caption submitted');
    res.json({ success: true, submission });
});

export const submitCaptionTrack = asyncHandler(async (req, res) => {
    const { userId } = req.auth();
    const { movieId, language, format } = req.query;
    const captionContent = req.body;

    if (!movieId || typeof movieId !== 'string') {
        throw new AppError('movieId is required', 400, 'INVALID_INPUT');
    }
    if (!language || typeof language !== 'string' || !language.trim()) {
        throw new AppError('language is required', 400, 'INVALID_INPUT');
    }
    if (typeof captionContent !== 'string') {
        throw new AppError('Caption file content is required', 400, 'INVALID_INPUT');
    }
    parseCaptionTrack(captionContent, format);

    const eligible = await userHasWatchedMovie(userId, movieId);
    if (!eligible) {
        throw new AppError(
            'You can only submit captions for movies you have a completed, paid booking for.',
            403,
            'NOT_ELIGIBLE_TO_SUBMIT'
        );
    }

    let submission;
    try {
        submission = await CaptionSubmission.create({
            movieId,
            language: language.trim(),
            contributorId: userId,
            captionContent,
            captionFormat: format,
        });
    } catch (error) {
        if (error.code === 11000) {
            throw new AppError('You already submitted a caption for this movie in this language.', 409, 'DUPLICATE_SUBMISSION');
        }
        throw error;
    }

    req.log.info({ movieId, language: submission.language, userId }, 'Caption track submitted');
    res.json({
        success: true,
        submission: {
            _id: submission._id,
            movieId: submission.movieId,
            language: submission.language,
            contributorId: submission.contributorId,
            captionFormat: submission.captionFormat,
            createdAt: submission.createdAt,
        },
    });
});

export const getCaptionCues = asyncHandler(async (req, res) => {
    const { submissionId } = req.params;
    if (!mongoose.isValidObjectId(submissionId)) {
        throw new AppError('Caption submission not found', 404, 'SUBMISSION_NOT_FOUND');
    }
    const submission = await CaptionSubmission.findById(submissionId)
        .select('+captionContent captionFormat movieId language');
    if (!submission) {
        throw new AppError('Caption submission not found', 404, 'SUBMISSION_NOT_FOUND');
    }
    if (!submission.captionContent || !submission.captionFormat) {
        throw new AppError('This submission has no in-player caption track', 404, 'CAPTION_TRACK_NOT_FOUND');
    }

    const submissions = await CaptionSubmission.find({
        movieId: submission.movieId,
        language: submission.language,
    }).select('votes createdAt');
    const winner = submissions.reduce((best, current) => {
        if (!best) return current;
        const score = current.votes.reduce((total, vote) => total + (vote.choice === 'up' ? 1 : -1), 0);
        const bestScore = best.votes.reduce((total, vote) => total + (vote.choice === 'up' ? 1 : -1), 0);
        if (score > bestScore || (score === bestScore && current.createdAt < best.createdAt)) return current;
        return best;
    }, null);
    if (!winner?._id.equals(submission._id)) {
        throw new AppError('Only the community-default caption track can be played', 404, 'CAPTION_TRACK_NOT_FOUND');
    }

    const cues = parseCaptionTrack(submission.captionContent, submission.captionFormat);
    res.json({ success: true, cues });
});

export const voteCaption = asyncHandler(async (req, res) => {
    const { userId } = req.auth();
    const { submissionId } = req.params;
    const { choice } = req.body;

    if (choice !== 'up' && choice !== 'down') {
        throw new AppError('choice must be "up" or "down"', 400, 'INVALID_CHOICE');
    }

    const submission = await CaptionSubmission.findById(submissionId);
    if (!submission) {
        throw new AppError('Caption submission not found', 404, 'SUBMISSION_NOT_FOUND');
    }

    const eligible = await userHasWatchedMovie(userId, submission.movieId);
    if (!eligible) {
        throw new AppError('You can only vote on captions for movies you have a completed, paid booking for.', 403, 'NOT_ELIGIBLE_TO_VOTE');
    }
    if (submission.contributorId === userId) {
        throw new AppError('You cannot vote on your own submission.', 403, 'SELF_VOTE_FORBIDDEN');
    }

    const updated = await CaptionSubmission.findOneAndUpdate(
        { _id: submissionId, 'votes.userId': userId },
        { $set: { 'votes.$.choice': choice } },
        { new: true }
    );

    const finalSubmission = updated || await CaptionSubmission.findOneAndUpdate(
        { _id: submissionId, 'votes.userId': { $ne: userId } },
        { $push: { votes: { userId, choice } } },
        { new: true }
    ) || await CaptionSubmission.findById(submissionId);

    req.log.info({ submissionId, userId, choice }, 'Caption vote cast');
    res.json({ success: true, submission: finalSubmission });
});

const tallyVotes = (submission) => {
    let up = 0;
    let down = 0;
    for (const vote of submission.votes) {
        if (vote.choice === 'up') up += 1;
        else if (vote.choice === 'down') down += 1;
    }
    return { up, down, score: up - down };
};

export const listCaptionsForMovie = asyncHandler(async (req, res) => {
    const { movieId } = req.params;

    const submissions = await CaptionSubmission.find({ movieId })
        .populate('contributorId', 'name image')
        .sort({ createdAt: 1 });

    const byLanguage = new Map();
    for (const submission of submissions) {
        const tally = tallyVotes(submission);
        const entry = {
            _id: submission._id,
            language: submission.language,
            fileUrl: submission.fileUrl,
            hasCaptionTrack: Boolean(submission.captionFormat),
            contributor: submission.contributorId,
            createdAt: submission.createdAt,
            ...tally,
        };
        if (!byLanguage.has(submission.language)) byLanguage.set(submission.language, []);
        byLanguage.get(submission.language).push(entry);
    }

    const languages = [...byLanguage.entries()].map(([language, entries]) => {
        const winner = entries.reduce((best, entry) => {
            if (!best) return entry;
            if (entry.score > best.score) return entry;
            if (entry.score === best.score && entry.createdAt < best.createdAt) return entry;
            return best;
        }, null);

        return {
            language,
            submissions: entries.map(entry => ({ ...entry, isCommunityDefault: entry._id.equals(winner._id) })),
        };
    });

    res.json({ success: true, languages });
});
