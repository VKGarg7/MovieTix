import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import { useAuth, useUser } from "@clerk/clerk-react";
import { useLocation, useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import { AppContext } from "./appContextObject";

axios.defaults.baseURL = import.meta.env.VITE_BASE_URL

const getTokenRef = { current: null };
const actingProfileRef = { current: null };
axios.interceptors.request.use(async (config) => {
  if (getTokenRef.current) {
    const token = await getTokenRef.current();
    if (token) config.headers.Authorization = `Bearer ${token}`;
  }
  if (actingProfileRef.current?.type === "sub") {
    config.headers["X-Acting-Profile"] = actingProfileRef.current.subProfileId;
  }
  return config;
});

const SELECTED_CITY_KEY = "movietix_selected_city";
const SELECTED_THEATER_KEY = "movietix_selected_theater";
const REFERRAL_CODE_KEY = "movietix_referral_code";
const SPOILER_SAFE_MODE_KEY = "movietix_spoiler_safe_mode";
const ACTING_PROFILE_KEY = "movietix_acting_profile";

export const AppProvider = ({ children }) => {
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminRole, setAdminRole] = useState(null);
  const [shows, setShows] = useState([]);
  const [favoriteMovies, setFavoriteMovies] = useState([]);

  const [selectedCity, setSelectedCityState] = useState(
    () => localStorage.getItem(SELECTED_CITY_KEY) || ""
  );
  const [selectedTheater, setSelectedTheaterState] = useState(() => {
    const stored = localStorage.getItem(SELECTED_THEATER_KEY);
    return stored ? JSON.parse(stored) : null;
  });

  const setSelectedCity = (city) => {
    setSelectedCityState(city);
    if (city) {
      localStorage.setItem(SELECTED_CITY_KEY, city);
    } else {
      localStorage.removeItem(SELECTED_CITY_KEY);
    }
    setSelectedTheater(null);
  };

  const setSelectedTheater = (theater) => {
    setSelectedTheaterState(theater);
    if (theater) {
      localStorage.setItem(SELECTED_THEATER_KEY, JSON.stringify(theater));
    } else {
      localStorage.removeItem(SELECTED_THEATER_KEY);
    }
  };

  const [spoilerSafeMode, setSpoilerSafeModeState] = useState(
    () => sessionStorage.getItem(SPOILER_SAFE_MODE_KEY) === "true"
  );
  const setSpoilerSafeMode = (enabled) => {
    setSpoilerSafeModeState(enabled);
    sessionStorage.setItem(SPOILER_SAFE_MODE_KEY, String(enabled));
  };

  const [actingProfile, setActingProfileState] = useState(() => {
    const stored = localStorage.getItem(ACTING_PROFILE_KEY);
    return stored ? JSON.parse(stored) : { type: "parent" };
  });
  const setActingProfile = (profile) => {
    setActingProfileState(profile);
    localStorage.setItem(ACTING_PROFILE_KEY, JSON.stringify(profile));
  };
  useEffect(() => {
    actingProfileRef.current = actingProfile;
  }, [actingProfile]);

  const image_base_url = import.meta.env.VITE_TMDB_IMAGE_BASE_URL;

  const { user, isLoaded: isUserLoaded } = useUser();
  const { getToken } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()

  useEffect(() => {
    getTokenRef.current = user ? getToken : null;
  }, [user, getToken]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const ref = params.get("ref");
    if (ref) {
      localStorage.setItem(REFERRAL_CODE_KEY, ref.toUpperCase());
    }
  }, [location.search]);

  const getPendingReferralCode = () => localStorage.getItem(REFERRAL_CODE_KEY) || "";

  const fetchIsAdmin = async () => {
    try {
      const { data } = await axios.get("/api/admin/is-admin");
      setIsAdmin(data.isAdmin === true);
      setAdminRole(data.role ?? null);
    } catch {
      setIsAdmin(false);
      setAdminRole(null);
      if (location.pathname.startsWith("/admin")) {
        navigate("/")
        toast.error("You are not authorized to access this page.")
      }
    }
  }

  const fetchShows = useCallback(async (theaterId) => {
    try {
      const { data } = await axios.get("/api/show/all", {
        params: theaterId ? { theaterId } : undefined,
      });
      if (data.success) {
        setShows(data.shows);
      } else {
        toast.error(data.message);
      }
    } catch (error) {
      console.error(error);
    }
  }, []);

  const fetchTheaters = useCallback(async (city) => {
    try {
      const { data } = await axios.get("/api/theater", {
        params: city ? { city } : undefined,
      });
      if (data.success) {
        return data.theaters;
      }
      toast.error(data.message);
      return [];
    } catch (error) {
      console.error(error);
      return [];
    }
  }, []);

  const fetchScreens = useCallback(async (theaterId) => {
    try {
      const { data } = await axios.get("/api/screen", { params: { theaterId } });
      if (data.success) {
        return data.screens;
      }
      toast.error(data.message);
      return [];
    } catch (error) {
      console.error(error);
      return [];
    }
  }, []);

  const fetchShowDetails = useCallback(async (movieId, theaterId) => {
    try {
      const { data } = await axios.get(`/api/show/${movieId}`, {
        params: theaterId ? { theaterId } : undefined,
      });
      if (data.success) {
        return data;
      }
      toast.error(data.message);
      return null;
    } catch (error) {
      console.error(error);
      return null;
    }
  }, []);

  const fetchFavoriteMovies = async () => {
    try {
      const { data } = await axios.get("/api/user/favorites");

        if (data.success) {
        setFavoriteMovies(data.movies)
      } else {
        toast.error(data.message)
      }
    } catch (error) {
      console.error(error);
    }
  };

  useEffect(() => {
    fetchShows(selectedTheater?._id);
  }, [selectedTheater, fetchShows]);

  useEffect(() => {
    if (user) {
      fetchIsAdmin();
      fetchFavoriteMovies();
    } else if (isUserLoaded) {
      // Only reset once Clerk has definitively resolved to "logged out" —
      // isLoaded is false (and user is undefined) during the initial auth
      // check on every page load, so resetting on that transient state would
      // wipe the acting profile out of localStorage on every refresh.
      setActingProfile({ type: "parent" });
    }
    // fetchIsAdmin/fetchFavoriteMovies close over getToken/location/navigate,
    // which aren't referentially stable — only re-run this when the user changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, isUserLoaded]);

  const value = {
    axios,
    fetchIsAdmin,
    user,
    getToken,
    navigate,
    isAdmin,
    adminRole,
    shows,
    favoriteMovies,
    fetchFavoriteMovies,
    fetchTheaters,
    fetchScreens,
    fetchShowDetails,
    getPendingReferralCode,
    image_base_url,
    selectedCity,
    setSelectedCity,
    selectedTheater,
    setSelectedTheater,
    spoilerSafeMode,
    setSpoilerSafeMode,
    actingProfile,
    setActingProfile,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};
