import express from 'express';
import { openSeatAuction, cancelSeatAuction, getSeatAuction, placeBid } from '../controllers/auctionController.js';
import { protectUser, protectAdmin } from '../middleware/auth.js';

const auctionRouter = express.Router();

/**
 * @openapi
 * /auction/show/{showId}:
 *   post:
 *     summary: Flag one seat on a premiere show for auction instead of direct sale
 *     tags: [Auction]
 *     security:
 *       - bearerAuth: []
 *     description: >
 *       Auth: admin only, scoped to the owning theater. Locks the seat out of normal
 *       sale immediately (reuses the same atomic seat-lock as checkout) and schedules
 *       the auction to close at closesAt.
 *     parameters:
 *       - in: path
 *         name: showId
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [seatId, closesAt]
 *             properties:
 *               seatId: { type: string, example: "A1" }
 *               closesAt: { type: string, example: "2026-08-08T18:00:00Z" }
 *               charityId: { type: string }
 *               charitySplitPercent: { type: number, example: 20 }
 *     responses:
 *       200:
 *         description: Auction opened
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       409:
 *         $ref: '#/components/responses/Conflict'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
auctionRouter.post('/show/:showId', protectAdmin, openSeatAuction);

/**
 * @openapi
 * /auction/show/{showId}/{auctionId}:
 *   delete:
 *     summary: Cancel an active seat auction, releasing the seat back to normal sale
 *     tags: [Auction]
 *     security:
 *       - bearerAuth: []
 *     description: "Auth: admin only, scoped to the owning theater."
 *     parameters:
 *       - in: path
 *         name: showId
 *         required: true
 *         schema: { type: string }
 *       - in: path
 *         name: auctionId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Auction cancelled
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
auctionRouter.delete('/show/:showId/:auctionId', protectAdmin, cancelSeatAuction);

/**
 * @openapi
 * /auction/show/{showId}:
 *   get:
 *     summary: Get the active seat auction for a show (if any), with the current highest bid
 *     tags: [Auction]
 *     description: "Auth: none (public). Bids are sealed — only the current highest amount is exposed, not bidder identity."
 *     parameters:
 *       - in: path
 *         name: showId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Active auction (or null)
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
auctionRouter.get('/show/:showId', getSeatAuction);

/**
 * @openapi
 * /auction/{auctionId}/bid:
 *   post:
 *     summary: Place a bid on an active seat auction
 *     tags: [Auction]
 *     security:
 *       - bearerAuth: []
 *     description: "Auth: signed-in user. Bid must strictly exceed the current highest bid."
 *     parameters:
 *       - in: path
 *         name: auctionId
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [amount]
 *             properties:
 *               amount: { type: number, example: 500 }
 *     responses:
 *       200:
 *         description: Bid accepted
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
auctionRouter.post('/:auctionId/bid', protectUser, placeBid);

export default auctionRouter;
