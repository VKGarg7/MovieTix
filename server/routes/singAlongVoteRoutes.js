import express from 'express';
import {
    castSingAlongVote,
    createSingAlongVote,
    getAdminSingAlongVotes,
    getEligibleSingAlongMusicals,
    getTheaterSingAlongVote,
    resolveSingAlongVote,
} from '../controllers/singAlongVoteController.js';
import { protectAdmin, protectUser } from '../middleware/auth.js';
import { publicApiLimiter } from '../middleware/rateLimit.js';

const singAlongVoteRouter = express.Router();

/**
 * @openapi
 * /sing-along-vote/theater/{theaterId}:
 *   get:
 *     summary: Get the active sing-along poll and live tally for a theater
 *     tags: [SingAlongVote]
 *     parameters:
 *       - in: path
 *         name: theaterId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Active poll, or null when the theater has no open poll
 *       404:
 *         $ref: '#/components/responses/NotFound'
 */
singAlongVoteRouter.get('/theater/:theaterId', publicApiLimiter, getTheaterSingAlongVote);

/**
 * @openapi
 * /sing-along-vote/theater/{theaterId}/vote:
 *   post:
 *     summary: Cast or change a vote for an eligible musical
 *     tags: [SingAlongVote]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: theaterId
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [movieId]
 *             properties:
 *               movieId: { type: string }
 *     responses:
 *       200:
 *         description: Updated poll tally
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       404:
 *         description: No active sing-along poll exists for this theater
 */
singAlongVoteRouter.post('/theater/:theaterId/vote', protectUser, castSingAlongVote);

/**
 * @openapi
 * /sing-along-vote/admin/musicals:
 *   get:
 *     summary: List eligible musical titles from the catalog for a theater vote
 *     tags: [SingAlongVote]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: theaterId
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Catalog movies tagged Music or Musical
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
singAlongVoteRouter.get('/admin/musicals', protectAdmin, getEligibleSingAlongMusicals);

/**
 * @openapi
 * /sing-along-vote/admin:
 *   get:
 *     summary: List sing-along polls for the selected or assigned theater
 *     tags: [SingAlongVote]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: theaterId
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Polls with candidate tallies and their resolution status
 *   post:
 *     summary: Open a theater poll with 2-8 eligible musicals
 *     tags: [SingAlongVote]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [theaterId, candidateMovieIds]
 *             properties:
 *               theaterId: { type: string }
 *               candidateMovieIds: { type: array, minItems: 2, maxItems: 8, items: { type: string } }
 *     responses:
 *       201:
 *         description: New poll opened
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       409:
 *         description: An active poll already exists for this theater
 */
singAlongVoteRouter.get('/admin', protectAdmin, getAdminSingAlongVotes);
singAlongVoteRouter.post('/admin', protectAdmin, createSingAlongVote);

/**
 * @openapi
 * /sing-along-vote/admin/{voteId}/resolve:
 *   post:
 *     summary: Approve a vote winner or substitute another musical, or reject the result
 *     tags: [SingAlongVote]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: voteId
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [action]
 *             properties:
 *               action: { type: string, enum: [approve, reject] }
 *               selectedMovieId: { type: string, description: Required for approval; may be an eligible substitute. }
 *               note: { type: string, description: Required when rejecting or substituting the winner. }
 *     responses:
 *       200:
 *         description: Poll outcome resolved
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       409:
 *         description: The poll has already been resolved or has too few votes
 */
singAlongVoteRouter.post('/admin/:voteId/resolve', protectAdmin, resolveSingAlongVote);

export default singAlongVoteRouter;
