import axios from 'axios';
import { logger } from '../configs/logger.js';

const openWeather = axios.create({
    baseURL: 'https://api.openweathermap.org/data/3.0',
});

export const getActiveSevereAdvisories = async ({ lat, lng }) => {
    if (!process.env.OPENWEATHER_API_KEY) return [];

    try {
        const { data } = await openWeather.get('/onecall', {
            params: {
                lat, lon: lng,
                exclude: 'minutely,hourly,daily,current',
                appid: process.env.OPENWEATHER_API_KEY,
            },
            timeout: 5000,
        });

        const now = Date.now();
        return (data?.alerts || [])
            .map(alert => ({
                event: alert.event,
                start: new Date(alert.start * 1000),
                end: new Date(alert.end * 1000),
                source: alert.sender_name,
            }))
            .filter(alert => alert.start.getTime() <= now && alert.end.getTime() >= now);
    } catch (error) {
        logger.warn({ err: error, lat, lng }, 'Weather advisory lookup failed');
        return [];
    }
};

export default openWeather;
