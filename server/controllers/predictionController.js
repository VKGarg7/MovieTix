import mongoose from 'mongoose';
import Movie from '../models/Movie.js';
import PointsTransaction from '../models/PointsTransaction.js';
import Prediction from '../models/Prediction.js';
import PredictionEntry from '../models/PredictionEntry.js';
import User from '../models/User.js';
import AppError from '../utils/AppError.js';
import asyncHandler from '../utils/asyncHandler.js';

export const PREDICTION_REWARD_POINTS = 10;

const getPredictionOrThrow = async predictionId => {
    if (!mongoose.Types.ObjectId.isValid(predictionId)) {
        throw new AppError('Invalid predictionId', 400, 'INVALID_INPUT');
    }
    const prediction = await Prediction.findById(predictionId);
    if (!prediction) throw new AppError('Prediction not found', 404, 'PREDICTION_NOT_FOUND');
    return prediction;
};

const createPredictionLedgerEntry = async transaction => {
    try {
        await PointsTransaction.create(transaction);
    } catch (error) {
        if (error.code !== 11000 || !error.keyPattern?.predictionEntryId) throw error;
    }
};

export const listPredictions = asyncHandler(async (req, res) => {
    const { userId } = req.auth?.() || {};
    const predictions = await Prediction.find()
        .populate('movieId', 'title poster_path release_date')
        .sort({ createdAt: -1 })
        .limit(50);
    const predictionIds = predictions.map(prediction => prediction._id);
    const entries = userId
        ? await PredictionEntry.find({ userId, prediction: { $in: predictionIds } }).lean()
        : [];
    const entryByPrediction = new Map(entries.map(entry => [entry.prediction.toString(), entry]));

    res.json({
        success: true,
        predictions: predictions.map(prediction => {
            const data = prediction.toObject();
            if (prediction.status !== 'resolved') data.correctAnswer = null;
            data.myPrediction = entryByPrediction.get(prediction._id.toString()) || null;
            return data;
        }),
    });
});

export const getPredictionLeaderboard = asyncHandler(async (_req, res) => {
    const leaders = await PointsTransaction.aggregate([
        { $match: { reason: { $in: ['prediction_reward', 'reversed_prediction_reward'] } } },
        { $group: { _id: '$user', points: { $sum: '$delta' } } },
        { $match: { points: { $gt: 0 } } },
        { $sort: { points: -1, _id: 1 } },
        { $limit: 20 },
        {
            $lookup: {
                from: User.collection.name,
                localField: '_id',
                foreignField: '_id',
                as: 'user',
            },
        },
        { $unwind: { path: '$user', preserveNullAndEmptyArrays: true } },
        { $project: { _id: 0, userId: '$_id', name: '$user.name', points: 1 } },
    ]);

    res.json({ success: true, leaderboard: leaders });
});

export const createPrediction = asyncHandler(async (req, res) => {
    const { userId } = req.auth();
    const { movieId, question, options, resolvesAt } = req.body;

    if (typeof movieId !== 'string' || !movieId.trim() || !(await Movie.exists({ _id: movieId.trim() }))) {
        throw new AppError('A valid movieId is required', 400, 'INVALID_INPUT');
    }
    if (typeof question !== 'string' || question.trim().length < 5 || question.trim().length > 300) {
        throw new AppError('question must be 5-300 characters', 400, 'INVALID_INPUT');
    }
    if (!Array.isArray(options) || options.length < 2 || options.length > 8
        || options.some(option => typeof option !== 'string' || !option.trim() || option.trim().length > 100)) {
        throw new AppError('Provide 2–8 non-empty options of at most 100 characters each', 400, 'INVALID_INPUT');
    }
    const cleanOptions = options.map(option => option.trim());
    if (new Set(cleanOptions.map(option => option.toLowerCase())).size !== cleanOptions.length) {
        throw new AppError('Prediction options must be unique', 400, 'INVALID_INPUT');
    }

    const resolutionDate = new Date(resolvesAt);
    if (!resolvesAt || Number.isNaN(resolutionDate.getTime()) || resolutionDate <= new Date()) {
        throw new AppError('resolvesAt must be a future date', 400, 'INVALID_INPUT');
    }

    const prediction = await Prediction.create({
        movieId: movieId.trim(),
        question: question.trim(),
        options: cleanOptions,
        resolvesAt: resolutionDate,
        createdBy: userId,
    });
    req.log.info({ predictionId: prediction._id.toString(), movieId, userId }, 'Prediction created');
    res.status(201).json({ success: true, prediction });
});

export const submitPrediction = asyncHandler(async (req, res) => {
    const { userId } = req.auth();
    const { predictionId } = req.params;
    const { answer } = req.body;
    if (typeof answer !== 'string' || !answer.trim()) {
        throw new AppError('answer is required', 400, 'INVALID_INPUT');
    }

    const prediction = await getPredictionOrThrow(predictionId);
    if (prediction.status !== 'open' || prediction.resolvesAt <= new Date()) {
        throw new AppError('This prediction is closed', 409, 'PREDICTION_CLOSED');
    }
    const selectedAnswer = prediction.options.find(option => option === answer.trim());
    if (!selectedAnswer) {
        throw new AppError('Select one of the listed options', 400, 'INVALID_ANSWER');
    }

    let entry;
    try {
        entry = await PredictionEntry.create({
            prediction: prediction._id,
            userId,
            answer: selectedAnswer,
        });
    } catch (error) {
        if (error.code === 11000 && error.keyPattern?.prediction && error.keyPattern?.userId) {
            throw new AppError('You have already predicted on this question', 409, 'ALREADY_PREDICTED');
        }
        throw error;
    }

    res.status(201).json({ success: true, prediction: entry });
});

export const resolvePrediction = asyncHandler(async (req, res) => {
    const { predictionId } = req.params;
    const { correctAnswer } = req.body;

    let prediction = await getPredictionOrThrow(predictionId);
    if (!prediction.options.includes(correctAnswer)) {
        throw new AppError('correctAnswer must match one of the prediction options', 400, 'INVALID_ANSWER');
    }
    if (prediction.status === 'open') {
        if (prediction.resolvesAt > new Date()) {
            throw new AppError('This prediction cannot be resolved before its resolution time', 409, 'PREDICTION_NOT_DUE');
        }
        prediction = await Prediction.findOneAndUpdate(
            { _id: predictionId, status: 'open' },
            { $set: { status: 'resolving', correctAnswer, resolvedAt: new Date() } },
            { new: true }
        );
    } else if (prediction.status !== 'resolving' || prediction.correctAnswer !== correctAnswer) {
        throw new AppError('This prediction cannot be resolved in its current state', 409, 'PREDICTION_CLOSED');
    }

    if (!prediction) {
        throw new AppError('This prediction changed state; refresh and try again', 409, 'PREDICTION_CLOSED');
    }

    const correctEntries = await PredictionEntry.find({ prediction: prediction._id, answer: correctAnswer });
    for (const entry of correctEntries) {
        await createPredictionLedgerEntry({
            user: entry.userId,
            delta: PREDICTION_REWARD_POINTS,
            reason: 'prediction_reward',
            description: `Prediction correct: ${prediction.question}`,
            predictionId: prediction._id,
            predictionEntryId: entry._id,
        });
        await PredictionEntry.updateOne(
            { _id: entry._id },
            { $set: { pointsAwarded: PREDICTION_REWARD_POINTS } }
        );
    }

    const resolved = await Prediction.findOneAndUpdate(
        { _id: prediction._id, status: 'resolving', correctAnswer },
        { $set: { status: 'resolved' } },
        { new: true }
    );
    res.json({ success: true, prediction: resolved, correctPredictors: correctEntries.length });
});

export const voidPrediction = asyncHandler(async (req, res) => {
    const { predictionId } = req.params;
    const { reason } = req.body;
    if (typeof reason !== 'string' || reason.trim().length < 5 || reason.trim().length > 500) {
        throw new AppError('A void reason of 5-500 characters is required', 400, 'INVALID_INPUT');
    }

    let prediction = await getPredictionOrThrow(predictionId);
    if (prediction.status === 'open' || prediction.status === 'resolved') {
        prediction = await Prediction.findOneAndUpdate(
            { _id: predictionId, status: prediction.status },
            { $set: { status: 'voiding', voidReason: reason.trim() } },
            { new: true }
        );
    } else if (prediction.status !== 'voiding') {
        throw new AppError('This prediction cannot be voided in its current state', 409, 'PREDICTION_CLOSED');
    }
    if (!prediction) {
        throw new AppError('This prediction changed state; refresh and try again', 409, 'PREDICTION_CLOSED');
    }

    const awards = await PointsTransaction.find({
        predictionId: prediction._id,
        reason: 'prediction_reward',
    });
    for (const award of awards) {
        await createPredictionLedgerEntry({
            user: award.user,
            delta: -award.delta,
            reason: 'reversed_prediction_reward',
            description: `Prediction voided: ${reason.trim()}`,
            predictionId: prediction._id,
            predictionEntryId: award.predictionEntryId,
        });
        await PredictionEntry.updateOne(
            { _id: award.predictionEntryId },
            { $set: { pointsAwarded: 0 } }
        );
    }

    const voided = await Prediction.findOneAndUpdate(
        { _id: prediction._id, status: 'voiding' },
        { $set: { status: 'void', correctAnswer: null, voidReason: reason.trim() } },
        { new: true }
    );
    res.json({ success: true, prediction: voided, reversedAwards: awards.length });
});
