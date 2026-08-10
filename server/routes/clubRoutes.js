import express from 'express';
import { createClub, listClubsForTheater, getClub, joinClub, leaveClub, setVisibility } from '../controllers/clubController.js';
import { protectUser } from '../middleware/auth.js';

const clubRouter = express.Router();

/**
 * @openapi
 * /clubs:
 *   post:
 *     summary: Create a genre/tag club scoped to a theater
 *     tags: [Club]
 *     security:
 *       - bearerAuth: []
 *     description: "Auth: signed-in user. Any user can create a club."
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [theaterId, name, genreOrTag]
 *             properties:
 *               theaterId: { type: string }
 *               name: { type: string, example: "Weekly Horror Night" }
 *               genreOrTag: { type: string, example: "Horror" }
 *     responses:
 *       200:
 *         description: Club created
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
clubRouter.post('/', protectUser, createClub);

/**
 * @openapi
 * /clubs/theater/{theaterId}:
 *   get:
 *     summary: List clubs at a theater
 *     tags: [Club]
 *     description: "Auth: none (public)."
 *     parameters:
 *       - in: path
 *         name: theaterId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Clubs at this theater
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
clubRouter.get('/theater/:theaterId', listClubsForTheater);

/**
 * @openapi
 * /clubs/{clubId}:
 *   get:
 *     summary: Get a club, its next matching upcoming show, and (if the viewer has opted in) the attendee list
 *     tags: [Club]
 *     description: >
 *       Auth: optional. Signed-in requests resolve the caller's own membership/visibility
 *       state; attendee names are only included when the caller is themselves an opted-in
 *       member of this club.
 *     parameters:
 *       - in: path
 *         name: clubId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Club detail
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
clubRouter.get('/:clubId', getClub);

/**
 * @openapi
 * /clubs/{clubId}/join:
 *   post:
 *     summary: Join a club
 *     tags: [Club]
 *     security:
 *       - bearerAuth: []
 *     description: "Auth: signed-in user."
 *     parameters:
 *       - in: path
 *         name: clubId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Joined
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       409:
 *         $ref: '#/components/responses/Conflict'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
clubRouter.post('/:clubId/join', protectUser, joinClub);

/**
 * @openapi
 * /clubs/{clubId}/leave:
 *   post:
 *     summary: Leave a club
 *     tags: [Club]
 *     security:
 *       - bearerAuth: []
 *     description: "Auth: signed-in user."
 *     parameters:
 *       - in: path
 *         name: clubId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Left
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
clubRouter.post('/:clubId/leave', protectUser, leaveClub);

/**
 * @openapi
 * /clubs/{clubId}/visibility:
 *   post:
 *     summary: Toggle whether you're visible to fellow club members when booked for the club's next show
 *     tags: [Club]
 *     security:
 *       - bearerAuth: []
 *     description: "Auth: signed-in user, must be a member of the club."
 *     parameters:
 *       - in: path
 *         name: clubId
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [visibleToClub]
 *             properties:
 *               visibleToClub: { type: boolean }
 *     responses:
 *       200:
 *         description: Visibility updated
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
clubRouter.post('/:clubId/visibility', protectUser, setVisibility);

export default clubRouter;
