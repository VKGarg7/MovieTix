import express from 'express';
import {
    createPrediction,
    getPredictionLeaderboard,
    listPredictions,
    resolvePrediction,
    submitPrediction,
    voidPrediction,
} from '../controllers/predictionController.js';
import { protectAdmin, protectUser } from '../middleware/auth.js';

const predictionRouter = express.Router();

/**
 * @openapi
 * /predictions:
 *   get:
 *     summary: List prediction questions and the signed-in user's entries
 *     tags: [Predictions]
 *     description: "Auth: optional. This is a free points-only social game; predictions have no entry fee or monetary payout."
 *     responses:
 *       200:
 *         description: Prediction questions; answers are hidden until resolved
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
predictionRouter.get('/', listPredictions);

/**
 * @openapi
 * /predictions/leaderboard:
 *   get:
 *     summary: Get the global points-only prediction leaderboard
 *     tags: [Predictions]
 *     description: "Auth: none. Only prediction-game points are counted; no money is wagered or paid."
 *     responses:
 *       200:
 *         description: Top prediction-game point earners
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
predictionRouter.get('/leaderboard', getPredictionLeaderboard);

/**
 * @openapi
 * /predictions/admin:
 *   post:
 *     summary: Create a free multiple-choice prediction question
 *     tags: [Predictions]
 *     security:
 *       - bearerAuth: []
 *     description: "Auth: admin only. No entry fee, point stake, odds, or monetary payout is supported."
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [movieId, question, options, resolvesAt]
 *             properties:
 *               movieId: { type: string }
 *               question: { type: string, minLength: 5, maxLength: 300 }
 *               options: { type: array, minItems: 2, maxItems: 8, items: { type: string } }
 *               resolvesAt: { type: string, format: date-time }
 *     responses:
 *       201:
 *         description: Question created
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
predictionRouter.post('/admin', protectAdmin, createPrediction);

/**
 * @openapi
 * /predictions/{predictionId}/entries:
 *   post:
 *     summary: Submit one free prediction for an open question
 *     tags: [Predictions]
 *     security:
 *       - bearerAuth: []
 *     description: "Auth: signed-in user. No points are deducted to submit."
 *     parameters:
 *       - in: path
 *         name: predictionId
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [answer]
 *             properties:
 *               answer: { type: string }
 *     responses:
 *       201:
 *         description: Prediction recorded
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       409:
 *         $ref: '#/components/responses/Conflict'
 */
predictionRouter.post('/:predictionId/entries', protectUser, submitPrediction);

/**
 * @openapi
 * /predictions/{predictionId}/resolve:
 *   post:
 *     summary: Resolve a prediction and award points to correct answers
 *     tags: [Predictions]
 *     security:
 *       - bearerAuth: []
 *     description: "Auth: admin only. Correct answers earn 10 ledger points; no real-money wagering or payouts."
 *     parameters:
 *       - in: path
 *         name: predictionId
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [correctAnswer]
 *             properties:
 *               correctAnswer: { type: string }
 *     responses:
 *       200:
 *         description: Prediction resolved
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       409:
 *         $ref: '#/components/responses/Conflict'
 */
predictionRouter.post('/:predictionId/resolve', protectAdmin, resolvePrediction);

/**
 * @openapi
 * /predictions/{predictionId}/void:
 *   post:
 *     summary: Void an ambiguous prediction and reverse any awarded points
 *     tags: [Predictions]
 *     security:
 *       - bearerAuth: []
 *     description: "Auth: admin only. Entries never consume points; any earlier reward is reversed in the points ledger."
 *     parameters:
 *       - in: path
 *         name: predictionId
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [reason]
 *             properties:
 *               reason: { type: string, minLength: 5, maxLength: 500 }
 *     responses:
 *       200:
 *         description: Prediction voided
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       409:
 *         $ref: '#/components/responses/Conflict'
 */
predictionRouter.post('/:predictionId/void', protectAdmin, voidPrediction);

export default predictionRouter;
