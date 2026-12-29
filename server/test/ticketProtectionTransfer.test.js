import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startTestDb, stopTestDb, clearTestDb } from './helpers/testDb.js';
import { createMockReq, invokeController } from './helpers/mockReqRes.js';
import { createTestTheater, createTestScreen, createTestMovie, createTestShow } from './helpers/factories.js';

vi.mock('../inngest/index.js', () => ({
    inngest: { send: vi.fn().mockResolvedValue(undefined) },
}));

let Booking, TicketTransfer, initiateDirectTransfer;

beforeAll(async () => {
    await startTestDb();
    ({ default: Booking } = await import('../models/Booking.js'));
    ({ default: TicketTransfer } = await import('../models/TicketTransfer.js'));
    ({ initiateDirectTransfer } = await import('../controllers/ticketTransferController.js'));
});

afterAll(async () => {
    await stopTestDb();
});

beforeEach(async () => {
    await clearTestDb();
});

const createTransferableBooking = async (ticketProtection) => {
    const theater = await createTestTheater();
    const screen = await createTestScreen(theater._id);
    const movie = await createTestMovie();
    const show = await createTestShow(movie._id, screen._id, {
        showDateTime: new Date(Date.now() + 24 * 60 * 60 * 1000),
        occupiedSeats: { A1: 'user-a' },
    });
    return Booking.create({
        user: 'user-a',
        show: show._id.toString(),
        amount: 108,
        bookedSeats: ['A1'],
        isPaid: true,
        status: 'confirmed',
        ticketProtection,
    });
};

describe('ticket transfer with ticket protection', () => {
    it('prevents transferring a ticket while its protection is unused', async () => {
        const booking = await createTransferableBooking({ purchased: true, feeAmount: 8 });
        const result = await invokeController(initiateDirectTransfer, createMockReq({
            userId: 'user-a',
            params: { bookingId: booking._id.toString() },
            body: { recipientEmail: 'friend@example.com' },
        }));

        expect(result.statusCode).toBe(400);
        expect(result.body.code).toBe('TICKET_PROTECTION_TRANSFER_RESTRICTED');
        expect(await TicketTransfer.countDocuments()).toBe(0);
    });

    it('keeps ordinary ticket transfers available when protection was not purchased', async () => {
        const booking = await createTransferableBooking();
        const result = await invokeController(initiateDirectTransfer, createMockReq({
            userId: 'user-a',
            params: { bookingId: booking._id.toString() },
            body: { recipientEmail: 'friend@example.com' },
        }));

        expect(result.statusCode).toBe(200);
        expect(await TicketTransfer.countDocuments({ booking: booking._id, status: 'pending' })).toBe(1);
    });
});
