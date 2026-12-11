/**
 * useWeather - Atmospheric weather hook
 *
 * Returns:
 * - condition: clear-night | sunny | cloudy | rainy | cosmic
 * - temperature: displayed temp string (e.g. "31°")
 * - locationName: city name from reverse geocoding
 * - label: human-readable label (e.g. "Sunny")
 * - greeting: time-appropriate greeting
 *
 * Mode is derived from:
 * 1. Live Open-Meteo data (if location is enabled in settings)
 * 2. Fallback: strictly "sunny" if location disabled or fetch fails
 */

import { useCallback } from 'react';
import { useServerQuery } from '@/hooks/useServerQuery';
import { mmkvAsyncStorage as AsyncStorage, mmkvStorage, isMMKVAvailable } from '@/utils/storage';

export type WeatherCondition = 'clear-night' | 'sunny' | 'cloudy' | 'rainy' | 'cosmic';

export interface WeatherData {
  condition: WeatherCondition;
  label: string;
  temperature: string;
  locationName: string | null;
  greeting: string;
  description: string;
  lastUpdated: Date;
  auroraColors?: AuroraColors;
  period?: string;
  weatherIcon?: string;
  isDaylight?: boolean;
}

// Backward-compatible legacy exports
export type WeatherIconType = 'sun' | 'moon' | 'partly-cloudy' | 'cloudy' | 'rainy';
export interface AuroraColors {
  primaryTop: string;
  primaryMid: string;
  primaryBottom: string;
  orb1: string;
  orb2: string;
  orb3: string;
  textPrimary: string;
  textSecondary: string;
  glassBg: string;
  glassBorder: string;
}
export type WeatherPeriod = 'morning' | 'afternoon' | 'evening' | 'night';

const WEATHER_MODES: Array<{ id: WeatherCondition; label: string; temp: string }> = [
  { id: 'clear-night', label: 'Clear Night', temp: '22°' },
  { id: 'sunny', label: 'Sunny', temp: '31°' },
  { id: 'cloudy', label: 'Cloudy', temp: '26°' },
  { id: 'rainy', label: 'Rainy', temp: '19°' },
  { id: 'cosmic', label: 'Cosmic', temp: '18°' },
];

function getGreeting(hour: number): string {
  if (hour >= 5 && hour < 12) return 'Good Morning';
  if (hour >= 12 && hour < 17) return 'Good Afternoon';
  if (hour >= 17 && hour < 21) return 'Good Evening';
  return 'Good Night';
}

function mapMeteoCondition(weathercode: number, isDay: number): WeatherCondition {
  if (weathercode >= 51) return 'rainy';
  if (weathercode === 3 || weathercode === 45 || weathercode === 48) return 'cloudy';
  if (weathercode === 2) return 'cloudy';
  return isDay === 0 ? 'clear-night' : 'sunny';
}

function getConditionDescription(condition: WeatherCondition): string {
  switch (condition) {
    case 'rainy':
      return 'Rain showers';
    case 'cloudy':
      return 'Partly cloudy';
    case 'clear-night':
      return 'Clear night';
    case 'cosmic':
      return 'Ambient mode';
    case 'sunny':
    default:
      return 'Clear sky';
  }
}

async function fetchLiveWeather(
  lat: number,
  lng: number
): Promise<{ condition: WeatherCondition; temp: string; description: string } | null> {
  try {
    const response = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current_weather=true`
    );
    if (!response.ok) return null;

    const data = await response.json();
    const current = data.current_weather;
    if (!current) return null;

    const temp = Math.round(current.temperature);
    const condition = mapMeteoCondition(current.weathercode, current.is_day);

    return {
      condition,
      temp: `${temp}°`,
      description: getConditionDescription(condition),
    };
  } catch {
    return null;
  }
}

async function getLocationName(lat: number, lng: number): Promise<string | null> {
  try {
    const response = await fetch(
      `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=json`,
      { headers: { 'User-Agent': 'FMS-Mobile-App/1.0' } }
    );
    if (!response.ok) return null;

    const data = await response.json();
    return data.address?.city ?? data.address?.town ?? data.address?.village ?? null;
  } catch {
    return null;
  }
}

async function computeWeather(lat: number | null, lng: number | null): Promise<WeatherData> {
  const now = new Date();
  const greeting = getGreeting(now.getHours());

  let condition: WeatherCondition = 'sunny';
  let temp = WEATHER_MODES.find((mode) => mode.id === 'sunny')!.temp;
  let description = getConditionDescription('sunny');
  let locationName: string | null = null;

  const storedBg = await AsyncStorage.getItem('fms_dashboard_background');
  if (storedBg) {
    const bgToCondition: Record<string, WeatherCondition> = {
      sunny: 'sunny',
      night: 'clear-night',
      midnight: 'clear-night',
      cloudy: 'cloudy',
      raining: 'rainy',
      cosmic: 'cosmic',
    };

    if (storedBg in bgToCondition) {
      condition = bgToCondition[storedBg];
      const meta = WEATHER_MODES.find((mode) => mode.id === condition);
      if (meta) {
        temp = meta.temp;
        description = getConditionDescription(condition);
      }
    }
  } else if (lat !== null && lng !== null) {
    const live = await fetchLiveWeather(lat, lng);
    if (live) {
      condition = live.condition;
      temp = live.temp;
      description = live.description;
    }
    locationName = await getLocationName(lat, lng);
  }

  const modeMeta = WEATHER_MODES.find((mode) => mode.id === condition) ?? WEATHER_MODES[1];

  return {
    condition,
    label: modeMeta.label.toUpperCase(),
    temperature: temp,
    locationName,
    greeting,
    description,
    lastUpdated: now,
  };
}

/**
 * Reads the wallpaper preference synchronously (MMKV) so it can be part of the
 * query key: picking a new wallpaper in Settings then resolves to a different
 * cache entry instead of waiting out the long staleTime. Without MMKV the value
 * is still read inside the query function; the key just can't see it.
 */
function readBackgroundPrefSync(): string {
  if (!isMMKVAvailable) return 'async';
  try {
    return mmkvStorage.getString('fms_dashboard_background') ?? 'none';
  } catch {
    return 'async';
  }
}

const WEATHER_STALE_MS = 30 * 60 * 1000;

export function useWeather() {
  // Location permission prompts are disabled in mobile dashboards to avoid
  // blocking the dashboard load path, so there are no coordinates yet; they are
  // still part of the key so live weather caches per location once re-enabled.
  const lat: number | null = null;
  const lng: number | null = null;
  const bgPref = readBackgroundPrefSync();

  // One shared key: every mounted consumer (e.g. TenantDashboard and
  // TenantGlassHeader) reads the same cache entry instead of recomputing.
  const query = useServerQuery<WeatherData>(
    ['weather', lat === null ? 'no-lat' : String(lat), lng === null ? 'no-lng' : String(lng), bgPref],
    async () => {
      try {
        // `fms_weather_location_enabled` is read for parity with the settings
        // toggle; both branches currently fall back to the static/cached mode.
        await AsyncStorage.getItem('fms_weather_location_enabled');
        return await computeWeather(lat, lng);
      } catch {
        return await computeWeather(null, null);
      }
    },
    {
      staleTime: WEATHER_STALE_MS,
      // Replaces the old 30-minute setInterval (which only ran with a location).
      refetchInterval: (q: { state: { data?: WeatherData } }) => (q.state.data?.locationName ? WEATHER_STALE_MS : false),
    }
  );

  const { refetch } = query;
  const refreshWeather = useCallback(async () => {
    await refetch();
  }, [refetch]);

  return {
    weather: query.data ?? null,
    loading: query.isLoading,
    error: query.error ? query.error.message : null,
    refreshWeather,
  };
}
