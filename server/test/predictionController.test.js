import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestDb, stopTestDb, clearTestDb } from './helpers/testDb.js';
import { createMockReq, invokeController } from './helpers/mockReqRes.js';
import { createTestMovie } from './helpers/factories.js';

let PointsTransaction, Prediction, PredictionEntry, User;
let createPrediction, getPredictionLeaderboard, listPredictions, resolvePrediction, submitPrediction, voidPrediction;

beforeAll(async () => {
    await startTestDb();
    ({ default: PointsTransaction } = await import('../models/PointsTransaction.js'));
    ({ default: Prediction } = await import('../models/Prediction.js'));
    ({ default: PredictionEntry } = await import('../models/PredictionEntry.js'));
    ({ default: User } = await import('../models/User.js'));
    ({
        createPrediction,
        getPredictionLeaderboard,
        listPredictions,
        resolvePrediction,
        submitPrediction,
        voidPrediction,
    } = await import('../controllers/predictionController.js'));
    await PointsTransaction.init();
    await PredictionEntry.init();
});

afterAll(async () => {
    await stopTestDb();
});

beforeEach(async () => {
    await clearTestDb();
    await createTestMovie('prediction-movie');
});

const createQuestion = async (overrides = {}) => Prediction.create({
    movieId: 'prediction-movie',
    question: 'Will the opening weekend exceed 100 crore?',
    options: ['Above 100 crore', '100 crore or less'],
    resolvesAt: new Date(Date.now() + 60_000),
    createdBy: 'admin-1',
    ...overrides,
});

const submit = (prediction, userId, answer) => invokeController(submitPrediction, createMockReq({
    userId,
    params: { predictionId: prediction._id.toString() },
    body: { answer },
}));

describe('points-only prediction game', () => {
    it('allows one free answer per user and does not deduct points', async () => {
        const prediction = await createQuestion();

        const first = await submit(prediction, 'viewer-1', 'Above 100 crore');
        const duplicate = await submit(prediction, 'viewer-1', '100 crore or less');
        const invalid = await submit(prediction, 'viewer-2', 'Maybe');

        expect(first.statusCode).toBe(201);
        expect(duplicate.statusCode).toBe(409);
        expect(invalid.statusCode).toBe(400);
        expect(await PredictionEntry.countDocuments({ prediction: prediction._id })).toBe(1);
        expect(await PointsTransaction.countDocuments()).toBe(0);
    });

    it('hides unresolved answers and shows the viewer their recorded choice', async () => {
        const prediction = await createQuestion({ correctAnswer: 'Above 100 crore' });
        await submit(prediction, 'viewer-1', 'Above 100 crore');

        const result = await invokeController(listPredictions, createMockReq({ userId: 'viewer-1' }));

        expect(result.body.predictions[0].correctAnswer).toBeNull();
        expect(result.body.predictions[0].myPrediction.answer).toBe('Above 100 crore');
        expect(result.body.predictions[0].movieId.title).toBe('Movie prediction-movie');
    });

    it('awards correct predictors exactly once and updates the global leaderboard', async () => {
        await User.create({
            _id: 'winner',
            name: 'Aditi',
            email: 'winner@example.com',
            image: 'https://example.com/winner.png',
        });
        const prediction = await createQuestion();
        await submit(prediction, 'winner', 'Above 100 crore');
        await submit(prediction, 'other', '100 crore or less');
        await Prediction.updateOne({ _id: prediction._id }, { $set: { resolvesAt: new Date(Date.now() - 1) } });

        const resolveReq = () => createMockReq({
            params: { predictionId: prediction._id.toString() },
            body: { correctAnswer: 'Above 100 crore' },
        });
        const first = await invokeController(resolvePrediction, resolveReq());
        const retry = await invokeController(resolvePrediction, resolveReq());

        expect(first.statusCode).toBe(200);
        expect(first.body.correctPredictors).toBe(1);
        expect(retry.statusCode).toBe(409);
        expect(await PointsTransaction.find({ user: 'winner', reason: 'prediction_reward' })).toHaveLength(1);
        expect(await PointsTransaction.find({ user: 'other' })).toHaveLength(0);

        const leaderboard = await invokeController(getPredictionLeaderboard, createMockReq());
        expect(leaderboard.body.leaderboard).toEqual([{ userId: 'winner', name: 'Aditi', points: 10 }]);
    });

    it('voids ambiguous questions and reverses any reward without charging entry points', async () => {
        const prediction = await createQuestion();
        await submit(prediction, 'winner', 'Above 100 crore');
        await Prediction.updateOne({ _id: prediction._id }, { $set: { resolvesAt: new Date(Date.now() - 1) } });
        await invokeController(resolvePrediction, createMockReq({
            params: { predictionId: prediction._id.toString() },
            body: { correctAnswer: 'Above 100 crore' },
        }));

        const result = await invokeController(voidPrediction, createMockReq({
            params: { predictionId: prediction._id.toString() },
            body: { reason: 'The official result was not published.' },
        }));

        expect(result.statusCode).toBe(200);
        expect(result.body.prediction.status).toBe('void');
        expect(await PointsTransaction.find({ user: 'winner' }).sort({ delta: 1 }).then(rows => rows.map(row => row.delta))).toEqual([-10, 10]);
        expect(await PointsTransaction.aggregate([
            { $match: { user: 'winner' } },
            { $group: { _id: null, balance: { $sum: '$delta' } } },
        ])).toEqual([{ _id: null, balance: 0 }]);

        const leaderboard = await invokeController(getPredictionLeaderboard, createMockReq());
        expect(leaderboard.body.leaderboard).toEqual([]);
        expect(await PredictionEntry.findOne({ prediction: prediction._id })).toMatchObject({ pointsAwarded: 0 });
    });

    it('rejects an answer after the resolution time and refuses an early admin resolution', async () => {
        const prediction = await createQuestion({ resolvesAt: new Date(Date.now() - 1) });

        expect((await submit(prediction, 'viewer-1', 'Above 100 crore')).statusCode).toBe(409);
        const earlyPrediction = await createQuestion({ resolvesAt: new Date(Date.now() + 60_000) });
        const earlyResolve = await invokeController(resolvePrediction, createMockReq({
            params: { predictionId: earlyPrediction._id.toString() },
            body: { correctAnswer: 'Above 100 crore' },
        }));

        expect(earlyResolve.statusCode).toBe(409);
        expect(await PointsTransaction.countDocuments()).toBe(0);
    });

    it('validates question creation and requires resolution time in the future', async () => {
        const created = await invokeController(createPrediction, createMockReq({
            userId: 'admin-1',
            body: {
                movieId: 'prediction-movie',
                question: 'Will it open above 100 crore?',
                options: ['Yes', 'No'],
                resolvesAt: new Date(Date.now() + 60_000).toISOString(),
            },
        }));
        const invalid = await invokeController(createPrediction, createMockReq({
            userId: 'admin-1',
            body: {
                movieId: 'prediction-movie',
                question: 'Will it open above 100 crore?',
                options: ['Yes', 'yes'],
                resolvesAt: new Date(Date.now() + 60_000).toISOString(),
            },
        }));

        expect(created.statusCode).toBe(201);
        expect(invalid.statusCode).toBe(400);
        expect(await Prediction.countDocuments()).toBe(1);
    });
});
