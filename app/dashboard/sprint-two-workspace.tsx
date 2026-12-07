"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ProfileAvatar } from "@/components/profile-avatar";
import { SkillListingImage } from "@/components/skill-listing-image";
import { SkillSwapLogo } from "@/components/skill-swap-logo";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { useAuth } from "@/lib/auth-context";
import { getAuthErrorMessage } from "@/lib/auth-errors";
import { db } from "@/lib/firebase";
import { useTheme } from "@/lib/theme-context";
import { getRecentMonths, timestampMonthKey } from "@/lib/analytics";
import { CommunityRankings, ExchangeWorkspace, IdVerificationForm } from "./enhancement-panels";
import { DEFAULT_SKILL_DURATION_MINUTES } from "@/lib/skill-listing-format";
import { IMAGE_UPLOAD_TYPES, MAX_IMAGE_UPLOAD_BYTES, uploadImageToCloudinary } from "@/lib/cloudinary";

type View = "discover" | "listings" | "requests" | "schedule" | "analytics" | "profile";
type SkillLevel = "beginner" | "intermediate" | "advanced";
type SwapRequestStatus = "pending" | "accepted" | "declined" | "cancelled" | "completed";

interface UserProfile {
  displayName?: string;
  photoURL?: string | null;
  bio?: string;
  role?: string;
  skillsOffered?: string[];
  learningGoals?: string[];
  rating?: number;
  ratingCount?: number;
  verified?: boolean;
  completedExchangeCount?: number;
  sentRequestCount?: number;
  receivedRequestCount?: number;
}

interface SkillListing {
  id: string;
  ownerId: string;
  ownerName: string;
  title: string;
  description: string;
  category: string;
  imageURL?: string | null;
  level: SkillLevel;
  tags: string[];
  status: "active" | "paused" | "removed";
  durationMinutes?: number;
  requestCount?: number;
  createdAt?: { toMillis?: () => number };
}

interface SwapRequest {
  id: string;
  fromUserId: string;
  toUserId: string;
  skillId: string;
  offeredSkillId: string | null;
  durationMinutes?: number;
  message: string;
  status: SwapRequestStatus;
  createdAt?: { toMillis?: () => number };
  scheduledAt?: Timestamp | null;
  scheduleStatus?: "proposed" | "selected" | "confirmed";
  scheduleDurationMinutes?: number;
  scheduleTimeZone?: string;
  scheduleOptions?: Timestamp[];
  scheduleSelectedIndex?: number | null;
  scheduleMode?: "online" | "onsite";
  schedulePlatform?: string;
  scheduleVenue?: string;
  scheduleNote?: string;
}

type NotificationKind =
  | "swap_request"
  | "swap_accepted"
  | "swap_declined"
  | "category_request"
  | "schedule_proposed"
  | "schedule_confirmed";

interface AppNotification {
  id: string;
  recipientId: string;
  actorId: string;
  requestId: string;
  kind: NotificationKind;
  read: boolean;
  createdAt?: { toMillis?: () => number };
  startAt?: Timestamp;
  durationMinutes?: number;
  scheduleMode?: "online" | "onsite";
  scheduleTimeZone?: string;
  schedulePlatform?: string;
  scheduleVenue?: string;
}

interface SwapRequestSnapshotState {
  userId: string | null;
  incoming: SwapRequest[];
  outgoing: SwapRequest[];
  incomingLoaded: boolean;
  outgoingLoaded: boolean;
  error: string | null;
}

const defaultCategories = ["Art & Design", "Business", "Cooking", "Crafts", "Language", "Music", "Technology", "Wellness", "Other"];
const DISCOVERY_PAGE_SIZE = 12;
const NOTIFICATION_PAGE_SIZE = 10;

function DashboardPagination({
  page,
  pageSize,
  total,
  onPageChange,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
}) {
  const pageCount = Math.ceil(total / pageSize);
  if (pageCount <= 1) return null;
  const currentPage = Math.min(page, pageCount - 1);
  return <div className="discovery-pagination">
    <span>{currentPage * pageSize + 1}–{Math.min((currentPage + 1) * pageSize, total)} of {total}</span>
    <div>
      <button className="secondary-action" type="button" disabled={currentPage === 0} onClick={() => onPageChange(Math.max(0, currentPage - 1))}>Previous</button>
      <button className="secondary-action" type="button" disabled={currentPage >= pageCount - 1} onClick={() => onPageChange(Math.min(pageCount - 1, currentPage + 1))}>Next</button>
    </div>
  </div>;
}

function parseList(value: string) {
  return [...new Set(value.split(",").map((item) => item.trim()).filter(Boolean))];
}

function listingDuration(listing?: SkillListing) {
  const duration = listing?.durationMinutes;
  return typeof duration === "number" && Number.isInteger(duration) && duration >= 15
    ? duration
    : DEFAULT_SKILL_DURATION_MINUTES;
}

function listingAvailabilityStatus(listing: SkillListing, ongoingListingIds: Set<string>) {
  if (ongoingListingIds.has(listing.id)) return "Ongoing swap";
  return listing.status === "active" ? "Active" : "Inactive";
}

function createdTime(listing: SkillListing) {
  return listing.createdAt?.toMillis?.() ?? 0;
}

function requestCreatedTime(request: SwapRequest) {
  return request.createdAt?.toMillis?.() ?? 0;
}

function requestScheduleSummary(request: SwapRequest) {
  if (!request.scheduleMode) return "No time proposed yet";

  const selectedTime = request.scheduleStatus === "confirmed" && request.scheduledAt
    ? request.scheduledAt
    : request.scheduleSelectedIndex !== null && request.scheduleSelectedIndex !== undefined
      ? request.scheduleOptions?.[request.scheduleSelectedIndex]
      : request.scheduleOptions?.[0];
  const modeDetails = request.scheduleMode === "online"
    ? ["Online", request.schedulePlatform].filter(Boolean).join(" · ")
    : ["Onsite", request.scheduleVenue].filter(Boolean).join(" · ");
  const status = request.scheduleStatus === "confirmed"
    ? "Confirmed"
    : request.scheduleStatus === "selected"
      ? "Awaiting confirmation"
      : "Proposed";
  const date = selectedTime?.toDate().toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

  return [
    modeDetails,
    status,
    date,
    request.scheduleMode === "online" ? request.scheduleNote : undefined,
  ].filter(Boolean).join(" · ");
}

function scheduledTimeRange(request: SwapRequest) {
  const start = request.scheduledAt?.toDate();
  if (!start) return "Time not set";

  const durationMinutes = request.scheduleDurationMinutes
    ?? request.durationMinutes
    ?? DEFAULT_SKILL_DURATION_MINUTES * 2;
  const end = new Date(start.getTime() + durationMinutes * 60_000);
  const dateOptions = { dateStyle: "medium" } as const;
  const timeOptions = { hour: "numeric", minute: "2-digit" } as const;
  const startDate = new Intl.DateTimeFormat(undefined, dateOptions).format(start);
  const endDate = new Intl.DateTimeFormat(undefined, dateOptions).format(end);
  const startTime = new Intl.DateTimeFormat(undefined, timeOptions).format(start);
  const endTime = new Intl.DateTimeFormat(undefined, timeOptions).format(end);
  const sameDate = new Intl.DateTimeFormat("en", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(start) === new Intl.DateTimeFormat("en", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(end);

  return `${startDate}, ${startTime}–${sameDate ? "" : `${endDate}, `}${endTime}`;
}

function calendarDateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function calendarGridDates(month: Date) {
  const firstDay = new Date(month.getFullYear(), month.getMonth(), 1);
  const dayCount = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cellCount = Math.ceil((firstDay.getDay() + dayCount) / 7) * 7;
  return Array.from({ length: cellCount }, (_, index) =>
    new Date(month.getFullYear(), month.getMonth(), index - firstDay.getDay() + 1));
}

function RequestExchangeDetails({
  request,
  listings,
  direction,
}: {
  request: SwapRequest;
  listings: SkillListing[];
  direction: "sent" | "received";
}) {
  const requestedListing = listings.find((listing) => listing.id === request.skillId);
  const offeredListing = request.offeredSkillId
    ? listings.find((listing) => listing.id === request.offeredSkillId)
    : undefined;
  const userOffers = direction === "sent"
    ? offeredListing?.title ?? "Selected when accepted"
    : requestedListing?.title ?? "Requested skill";
  const userReceives = direction === "sent"
    ? requestedListing?.title ?? "Requested skill"
    : offeredListing?.title ?? "Choose a skill from the requester";
  const duration = typeof request.durationMinutes === "number"
    ? `${request.durationMinutes} min combined`
    : `${listingDuration(requestedListing)} min for the requested skill; total set on acceptance`;

  return <div className="request-exchange-details">
    <div><span>You offer</span><strong>{userOffers}</strong></div>
    <div><span>You receive</span><strong>{userReceives}</strong></div>
    <div><span>Duration</span><strong>{duration}</strong></div>
  </div>;
}

function ScheduledSwapCard({
  request,
  listings,
  currentUserId,
  currentTime,
}: {
  request: SwapRequest;
  listings: SkillListing[];
  currentUserId: string;
  currentTime: number | null;
}) {
  const scheduledAt = request.scheduledAt;
  if (!scheduledAt) return null;

  const direction = request.fromUserId === currentUserId ? "sent" : "received";
  const otherUserId = direction === "sent" ? request.toUserId : request.fromUserId;
  const requestedListing = listings.find((listing) => listing.id === request.skillId);
  const durationMinutes = request.scheduleDurationMinutes
    ?? request.durationMinutes
    ?? DEFAULT_SKILL_DURATION_MINUTES * 2;
  const isPast = currentTime !== null && scheduledAt.toMillis() < currentTime;
  const meetingDetails = request.scheduleMode === "onsite"
    ? ["Onsite", request.scheduleVenue]
    : request.scheduleMode === "online"
      ? ["Online", request.schedulePlatform, request.scheduleNote]
      : [request.scheduleNote];

  return <article className="request-card">
    <div className="request-card-heading">
      <div>
        <p className="dashboard-eyebrow">{isPast ? "PAST SWAP" : "UPCOMING SWAP"}</p>
        <h3>{requestedListing?.title ?? "Skill exchange"}</h3>
      </div>
      <span className={`request-status ${request.status}`}>
        {request.status === "completed" ? "Completed" : isPast ? "Needs rescheduling" : "Upcoming"}
      </span>
    </div>
    <p className="request-participant">With <Link href={`/profile/${otherUserId}`}>community member</Link></p>
    <RequestExchangeDetails request={request} listings={listings} direction={direction} />
    <p className="request-schedule-details">
      {scheduledTimeRange(request)} · {durationMinutes} minutes · {meetingDetails.filter(Boolean).join(" · ")}
    </p>
  </article>;
}

function notificationCreatedTime(notification: AppNotification) {
  return notification.createdAt?.toMillis?.() ?? 0;
}

function notificationMessage(notification: AppNotification) {
  if (notification.kind === "category_request") return "A member requested a new skill category.";
  if (notification.kind === "swap_request") return "You received a new swap request.";
  if (notification.kind === "swap_accepted") return "Your swap request was accepted.";
  if (notification.kind === "swap_declined") return "Your swap request was declined.";

  const heading = notification.kind === "schedule_proposed"
    ? "A swap time was proposed"
    : "A swap time was confirmed";
  const start = notification.startAt?.toDate();
  const durationMinutes = notification.durationMinutes;
  if (!start || typeof durationMinutes !== "number" || durationMinutes <= 0) return heading;

  const end = new Date(start.getTime() + durationMinutes * 60_000);
  const timeZone = notification.scheduleTimeZone;
  const timeOptions = { ...(timeZone ? { timeZone } : {}), hour: "numeric", minute: "2-digit" } as const;
  const dateOptions = { ...(timeZone ? { timeZone } : {}), dateStyle: "medium" } as const;
  const dateKeyOptions = {
    ...(timeZone ? { timeZone } : {}),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  } as const;
  const startDate = new Intl.DateTimeFormat(undefined, dateOptions).format(start);
  const startLabel = new Intl.DateTimeFormat(undefined, timeOptions).format(start);
  const endLabel = new Intl.DateTimeFormat(undefined, timeOptions).format(end);
  const sameDate = new Intl.DateTimeFormat("en", dateKeyOptions).format(start)
    === new Intl.DateTimeFormat("en", dateKeyOptions).format(end);
  const endDate = sameDate ? "" : `${new Intl.DateTimeFormat(undefined, dateOptions).format(end)} `;
  const mode = notification.scheduleMode === "onsite" ? "Onsite" : "Online";
  const meetingDetails = notification.scheduleMode === "onsite"
    ? notification.scheduleVenue
    : notification.schedulePlatform;

  return `${heading}: ${mode}, ${startDate} ${startLabel}–${endDate}${endLabel} (${durationMinutes} min)${meetingDetails ? ` · ${meetingDetails}` : ""}`;
}

export default function SprintTwoWorkspace() {
  const { user, loading, signOut } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const router = useRouter();
  const [currentTime, setCurrentTime] = useState<number | null>(null);
  const [calendarMonth, setCalendarMonth] = useState<Date | null>(null);
  const [selectedCalendarDay, setSelectedCalendarDay] = useState<string | null>(null);
  const [view, setView] = useState<View>("discover");
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [listings, setListings] = useState<SkillListing[]>([]);
  const [approvedCategories, setApprovedCategories] = useState<string[]>([]);
  const [customCategories, setCustomCategories] = useState<string[]>([]);
  const [inactiveCategories, setInactiveCategories] = useState<string[]>([]);
  const [requestSnapshot, setRequestSnapshot] = useState<SwapRequestSnapshotState>({
    userId: null,
    incoming: [],
    outgoing: [],
    incomingLoaded: false,
    outgoingLoaded: false,
    error: null,
  });
  const [notificationSnapshot, setNotificationSnapshot] = useState<{
    userId: string | null;
    notifications: AppNotification[];
    error: string | null;
  }>({ userId: null, notifications: [], error: null });
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [selectedOfferSkills, setSelectedOfferSkills] = useState<Record<string, string>>({});
  const [bio, setBio] = useState("");
  const [skillsText, setSkillsText] = useState("");
  const [goalsText, setGoalsText] = useState("");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All categories");
  const [discoverySort, setDiscoverySort] = useState<"newest" | "oldest" | "popular" | "title">("newest");
  const [discoveryPage, setDiscoveryPage] = useState(0);
  const [listingSort, setListingSort] = useState<"newest" | "oldest">("newest");
  const [listingPage, setListingPage] = useState(0);
  const [incomingRequestSort, setIncomingRequestSort] = useState<"newest" | "oldest">("newest");
  const [outgoingRequestSort, setOutgoingRequestSort] = useState<"newest" | "oldest">("newest");
  const [incomingRequestPage, setIncomingRequestPage] = useState(0);
  const [outgoingRequestPage, setOutgoingRequestPage] = useState(0);
  const [notificationPage, setNotificationPage] = useState(0);
  const [editing, setEditing] = useState<SkillListing | null>(null);
  const [showEditor, setShowEditor] = useState(false);
  const [showCategoryRequestForm, setShowCategoryRequestForm] = useState(false);
  const [categoryRequestName, setCategoryRequestName] = useState("");
  const [categoryRequestReason, setCategoryRequestReason] = useState("");
  const [requestFormFor, setRequestFormFor] = useState<string | null>(null);
  const [requestMessage, setRequestMessage] = useState("");
  const [loadingData, setLoadingData] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sendingRequestFor, setSendingRequestFor] = useState<string | null>(null);
  const [sendingCategoryRequest, setSendingCategoryRequest] = useState(false);
  const [processingRequestId, setProcessingRequestId] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const refreshScheduleDate = () => {
      const now = new Date();
      setCurrentTime(now.getTime());
      setCalendarMonth((month) => month ?? new Date(now.getFullYear(), now.getMonth(), 1));
      setSelectedCalendarDay((day) => day ?? calendarDateKey(now));
    };
    const initialization = window.setTimeout(refreshScheduleDate, 0);
    const refreshCurrentTime = () => setCurrentTime(Date.now());
    const interval = window.setInterval(refreshCurrentTime, 60_000);
    return () => {
      window.clearTimeout(initialization);
      window.clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    if (!loading && !user) router.replace("/");
  }, [loading, router, user]);

  useEffect(() => {
    if (!user) return;
    const currentUser = user;
    let active = true;
    async function loadDashboard() {
      setLoadingData(true);
      setError(null);
      try {
        const profileSnapshot = await getDoc(doc(db, "users", currentUser.uid));
        if (!profileSnapshot.exists()) throw new Error("Your profile is missing. Sign out and sign in again.");
        const nextProfile = profileSnapshot.data() as UserProfile;
        if (!active) return;
        setProfile(nextProfile);
        setBio(nextProfile.bio ?? "");
        setSkillsText((nextProfile.skillsOffered ?? []).join(", "));
        setGoalsText((nextProfile.learningGoals ?? []).join(", "));
      } catch (loadError) {
        if (active) setError(getAuthErrorMessage(loadError));
      } finally {
        if (active) setLoadingData(false);
      }
    }
    void loadDashboard();
    return () => { active = false; };
  }, [user]);

  useEffect(() => {
    if (!user) return;
    const activeSkills = new Map<string, SkillListing>();
    const ownSkills = new Map<string, SkillListing>();
    const publishListings = () => {
      const merged = new Map(activeSkills);
      ownSkills.forEach((listing, id) => merged.set(id, listing));
      setListings([...merged.values()].sort((first, second) => createdTime(second) - createdTime(first)));
    };
    const handleError = (listenerError: Error) => {
      setError(`Unable to stream skill listings: ${getAuthErrorMessage(listenerError)}`);
    };
    const unsubscribeActive = onSnapshot(
      query(collection(db, "skills"), where("status", "==", "active")),
      (snapshot) => {
        activeSkills.clear();
        snapshot.docs.forEach((skillDoc) => activeSkills.set(skillDoc.id, {
          id: skillDoc.id,
          ...skillDoc.data(),
        } as SkillListing));
        publishListings();
      },
      handleError,
    );
    const unsubscribeOwn = onSnapshot(
      query(collection(db, "skills"), where("ownerId", "==", user.uid)),
      (snapshot) => {
        ownSkills.clear();
        snapshot.docs.forEach((skillDoc) => ownSkills.set(skillDoc.id, {
          id: skillDoc.id,
          ...skillDoc.data(),
        } as SkillListing));
        publishListings();
      },
      handleError,
    );
    return () => {
      unsubscribeActive();
      unsubscribeOwn();
    };
  }, [user]);

  useEffect(() => {
    if (!user) return;
    return onSnapshot(
      collection(db, "categories"),
      (snapshot) => {
        setCustomCategories(snapshot.docs
          .filter((categoryDoc) => categoryDoc.data().status === "active")
          .map((categoryDoc) => String(categoryDoc.data().name ?? "").trim())
          .filter(Boolean));
        setInactiveCategories(snapshot.docs
          .filter((categoryDoc) => categoryDoc.data().status === "inactive")
          .map((categoryDoc) => String(categoryDoc.data().name ?? "").trim())
          .filter(Boolean));
      },
      (listenerError) => setError(`Unable to load custom categories: ${getAuthErrorMessage(listenerError)}`),
    );
  }, [user]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    const unsubscribe = onSnapshot(
      query(collection(db, "categoryRequests"), where("status", "==", "approved")),
      (snapshot) => {
        if (!active) return;
        setApprovedCategories(snapshot.docs
          .map((categoryDoc) => String(categoryDoc.data().name ?? "").trim())
          .filter(Boolean));
      },
      (listenerError) => {
        if (!active) return;
        const message = listenerError instanceof Error && "code" in listenerError
          && listenerError.code === "permission-denied"
          ? "Firestore denied access to approved categories. Deploy the latest Firestore rules, then reload."
          : `Unable to load approved categories: ${getAuthErrorMessage(listenerError)}`;
        setError(message);
      },
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, [user]);

  const userRole = profile?.role;

  useEffect(() => {
    if (userRole === "admin") router.replace("/admin");
  }, [router, userRole]);

  useEffect(() => {
    if (!user || !userRole) return;
    return onSnapshot(
      query(collection(db, "notifications"), where("recipientId", "==", user.uid)),
      (snapshot) => {
        setNotificationSnapshot({
          userId: user.uid,
          notifications: snapshot.docs
            .map((notificationDoc) => ({ id: notificationDoc.id, ...notificationDoc.data() }) as AppNotification)
            .sort((first, second) => notificationCreatedTime(second) - notificationCreatedTime(first)),
          error: null,
        });
      },
      (listenerError) => {
        const permissionDenied = listenerError instanceof Error
          && "code" in listenerError
          && listenerError.code === "permission-denied";
        setNotificationSnapshot({
          userId: user.uid,
          notifications: [],
          error: permissionDenied
            ? "Firestore denied notification access. Deploy the latest firestore.rules, then reload."
            : `Unable to load notifications: ${getAuthErrorMessage(listenerError)}`,
        });
      },
    );
  }, [user, userRole]);

  useEffect(() => {
    if (!user || !userRole || userRole === "admin") return;
    const currentUserId = user.uid;
    let active = true;
    let incomingLoaded = false;
    let outgoingLoaded = false;

    function finishInitialLoad() {
      if (incomingLoaded && outgoingLoaded && active) {
        setRequestSnapshot((current) => current.userId === currentUserId
          ? { ...current, incomingLoaded: true, outgoingLoaded: true }
          : {
              userId: currentUserId,
              incoming: [],
              outgoing: [],
              incomingLoaded: true,
              outgoingLoaded: true,
              error: null,
            });
      }
    }

    const incomingUnsubscribe = onSnapshot(
      query(collection(db, "swapRequests"), where("toUserId", "==", currentUserId)),
      (snapshot) => {
        if (!active) return;
        const requests = snapshot.docs
          .map((requestDoc) => ({ id: requestDoc.id, ...requestDoc.data() }) as SwapRequest)
          .sort((first, second) => requestCreatedTime(second) - requestCreatedTime(first));
        setRequestSnapshot((current) => {
          const previous = current.userId === currentUserId ? current : {
            userId: currentUserId,
            incoming: [],
            outgoing: [],
            incomingLoaded: false,
            outgoingLoaded: false,
            error: null,
          };
          return { ...previous, incoming: requests, incomingLoaded: true };
        });
        incomingLoaded = true;
        finishInitialLoad();
      },
      (listenerError) => {
        if (!active) return;
        const message = `Unable to load received swap requests: ${getAuthErrorMessage(listenerError)}`;
        setRequestSnapshot((current) => {
          const previous = current.userId === currentUserId ? current : {
            userId: currentUserId,
            incoming: [],
            outgoing: [],
            incomingLoaded: false,
            outgoingLoaded: false,
            error: null,
          };
          return { ...previous, incomingLoaded: true, error: previous.error ?? message };
        });
        incomingLoaded = true;
        finishInitialLoad();
      },
    );
    const outgoingUnsubscribe = onSnapshot(
      query(collection(db, "swapRequests"), where("fromUserId", "==", currentUserId)),
      (snapshot) => {
        if (!active) return;
        const requests = snapshot.docs
          .map((requestDoc) => ({ id: requestDoc.id, ...requestDoc.data() }) as SwapRequest)
          .sort((first, second) => requestCreatedTime(second) - requestCreatedTime(first));
        setRequestSnapshot((current) => {
          const previous = current.userId === currentUserId ? current : {
            userId: currentUserId,
            incoming: [],
            outgoing: [],
            incomingLoaded: false,
            outgoingLoaded: false,
            error: null,
          };
          return { ...previous, outgoing: requests, outgoingLoaded: true };
        });
        outgoingLoaded = true;
        finishInitialLoad();
      },
      (listenerError) => {
        if (!active) return;
        const message = `Unable to load sent swap requests: ${getAuthErrorMessage(listenerError)}`;
        setRequestSnapshot((current) => {
          const previous = current.userId === currentUserId ? current : {
            userId: currentUserId,
            incoming: [],
            outgoing: [],
            incomingLoaded: false,
            outgoingLoaded: false,
            error: null,
          };
          return { ...previous, outgoingLoaded: true, error: previous.error ?? message };
        });
        outgoingLoaded = true;
        finishInitialLoad();
      },
    );

    return () => {
      active = false;
      incomingUnsubscribe();
      outgoingUnsubscribe();
    };
  }, [user, userRole]);

  const requestSnapshotIsCurrent = requestSnapshot.userId === user?.uid;
  const incomingRequests = requestSnapshotIsCurrent ? requestSnapshot.incoming : [];
  const outgoingRequests = requestSnapshotIsCurrent ? requestSnapshot.outgoing : [];
  const ongoingListingIds = new Set(
    [...incomingRequests, ...outgoingRequests]
      .filter((request) => request.status === "accepted")
      .flatMap((request) => [
        request.skillId,
        ...(request.offeredSkillId ? [request.offeredSkillId] : []),
      ]),
  );
  const myListings = listings.filter((listing) => listing.ownerId === user?.uid && listing.status !== "removed");
  const categories = useMemo(
    () => {
      const uniqueCategories = new Map<string, string>();
      [...defaultCategories, ...approvedCategories, ...customCategories]
        .filter((name) => !inactiveCategories.some((inactiveName) => inactiveName.toLowerCase() === name.trim().toLowerCase()))
        .forEach((name) => {
        const normalizedName = name.trim().toLowerCase();
        if (normalizedName && !uniqueCategories.has(normalizedName)) {
          uniqueCategories.set(normalizedName, name.trim());
        }
      });
      return [...uniqueCategories.values()];
    },
    [approvedCategories, customCategories, inactiveCategories],
  );
  const discoveredListings = useMemo(() => {
    const term = search.trim().toLowerCase();
    return listings.filter((listing) => {
      if (listing.status !== "active" || listing.ownerId === user?.uid) return false;
      if (category !== "All categories" && listing.category !== category) return false;
      return !term || [listing.title, listing.description, listing.category, listing.ownerName, ...listing.tags]
        .some((text) => text?.toLowerCase().includes(term));
    });
  }, [category, listings, search, user?.uid]);
  const sortedDiscoveredListings = useMemo(() => [...discoveredListings].sort((first, second) => {
    if (discoverySort === "popular") {
      return (second.requestCount ?? 0) - (first.requestCount ?? 0) || createdTime(second) - createdTime(first);
    }
    if (discoverySort === "oldest") return createdTime(first) - createdTime(second);
    if (discoverySort === "title") return first.title.localeCompare(second.title);
    return createdTime(second) - createdTime(first);
  }), [discoveredListings, discoverySort]);
  const discoveryPageCount = Math.ceil(sortedDiscoveredListings.length / DISCOVERY_PAGE_SIZE);
  const currentDiscoveryPage = Math.min(discoveryPage, Math.max(0, discoveryPageCount - 1));
  const visibleDiscoveredListings = sortedDiscoveredListings.slice(
    currentDiscoveryPage * DISCOVERY_PAGE_SIZE,
    (currentDiscoveryPage + 1) * DISCOVERY_PAGE_SIZE,
  );
  const sortedMyListings = [...myListings].sort((first, second) =>
    (listingSort === "newest" ? -1 : 1) * (createdTime(first) - createdTime(second)));
  const currentListingPage = Math.min(listingPage, Math.max(0,
    Math.ceil(sortedMyListings.length / DISCOVERY_PAGE_SIZE) - 1));
  const visibleMyListings = sortedMyListings.slice(
    currentListingPage * DISCOVERY_PAGE_SIZE,
    (currentListingPage + 1) * DISCOVERY_PAGE_SIZE,
  );
  const sortedIncomingRequests = [...incomingRequests].sort((first, second) =>
    (incomingRequestSort === "newest" ? -1 : 1) * (requestCreatedTime(first) - requestCreatedTime(second)));
  const sortedOutgoingRequests = [...outgoingRequests].sort((first, second) =>
    (outgoingRequestSort === "newest" ? -1 : 1) * (requestCreatedTime(first) - requestCreatedTime(second)));
  const currentIncomingRequestPage = Math.min(incomingRequestPage, Math.max(0,
    Math.ceil(sortedIncomingRequests.length / DISCOVERY_PAGE_SIZE) - 1));
  const currentOutgoingRequestPage = Math.min(outgoingRequestPage, Math.max(0,
    Math.ceil(sortedOutgoingRequests.length / DISCOVERY_PAGE_SIZE) - 1));
  const visibleIncomingRequests = sortedIncomingRequests.slice(
    currentIncomingRequestPage * DISCOVERY_PAGE_SIZE,
    (currentIncomingRequestPage + 1) * DISCOVERY_PAGE_SIZE,
  );
  const visibleOutgoingRequests = sortedOutgoingRequests.slice(
    currentOutgoingRequestPage * DISCOVERY_PAGE_SIZE,
    (currentOutgoingRequestPage + 1) * DISCOVERY_PAGE_SIZE,
  );
  const loadingRequests = !requestSnapshotIsCurrent || !requestSnapshot.incomingLoaded || !requestSnapshot.outgoingLoaded;
  const requestLoadError = requestSnapshotIsCurrent ? requestSnapshot.error : null;
  const scheduledSwaps = [...incomingRequests, ...outgoingRequests]
    .filter((request) => (request.status === "accepted" || request.status === "completed")
      && request.scheduledAt
      && (request.scheduleStatus === "confirmed" || !request.scheduleStatus))
    .sort((first, second) =>
      (first.scheduledAt?.toMillis() ?? 0) - (second.scheduledAt?.toMillis() ?? 0));
  const upcomingScheduledSwaps = currentTime === null ? scheduledSwaps : scheduledSwaps.filter(
    (request) => (request.scheduledAt?.toMillis() ?? 0) >= currentTime,
  );
  const pastScheduledSwaps = currentTime === null ? [] : scheduledSwaps.filter(
    (request) => (request.scheduledAt?.toMillis() ?? 0) < currentTime,
  ).reverse();
  const calendarEventsByDate = new Map<string, SwapRequest[]>();
  scheduledSwaps.forEach((request) => {
    const scheduledAt = request.scheduledAt?.toDate();
    if (!scheduledAt) return;
    const dateKey = calendarDateKey(scheduledAt);
    calendarEventsByDate.set(dateKey, [...(calendarEventsByDate.get(dateKey) ?? []), request]);
  });
  const calendarDates = calendarMonth ? calendarGridDates(calendarMonth) : [];
  const selectedCalendarDate = calendarDates.find((date) => calendarDateKey(date) === selectedCalendarDay);
  const selectedDaySwaps = selectedCalendarDay ? calendarEventsByDate.get(selectedCalendarDay) ?? [] : [];
  const notifications = notificationSnapshot.userId === user?.uid ? notificationSnapshot.notifications : [];
  const currentNotificationPage = Math.min(notificationPage, Math.max(0,
    Math.ceil(notifications.length / NOTIFICATION_PAGE_SIZE) - 1));
  const visibleNotifications = notifications.slice(
    currentNotificationPage * NOTIFICATION_PAGE_SIZE,
    (currentNotificationPage + 1) * NOTIFICATION_PAGE_SIZE,
  );
  const notificationError = notificationSnapshot.userId === user?.uid ? notificationSnapshot.error : null;
  const unreadNotificationCount = notifications.filter((notification) => !notification.read).length;
  const personalSwaps = [...incomingRequests, ...outgoingRequests];
  const acceptedSwaps = personalSwaps.filter((request) => request.status === "accepted" || request.status === "completed").length;
  const decidedSwaps = personalSwaps.filter((request) => request.status === "accepted" || request.status === "completed" || request.status === "declined").length;
  const acceptanceRate = decidedSwaps ? Math.round((acceptedSwaps / decidedSwaps) * 100) : 0;
  const personalMonthlyActivity = getRecentMonths().map((month) => ({
    ...month,
    newListings: myListings.filter((listing) => timestampMonthKey(listing.createdAt) === month.key).length,
    swapRequests: personalSwaps.filter((request) => timestampMonthKey(request.createdAt) === month.key).length,
  }));
  const personalCategories = [...myListings.filter((listing) => listing.status === "active").reduce((counts, listing) => {
    counts.set(listing.category, (counts.get(listing.category) ?? 0) + 1);
    return counts;
  }, new Map<string, number>()).entries()]
    .sort((first, second) => second[1] - first[1])
    .slice(0, 5);
  const maxPersonalActivity = Math.max(1, ...personalMonthlyActivity.flatMap(({ newListings, swapRequests }) => [newListings, swapRequests]));
  const maxPersonalCategory = Math.max(1, ...personalCategories.map(([, count]) => count));

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) return;
    setSaving(true); setError(null); setNotice(null);
    const update = { bio: bio.trim(), skillsOffered: parseList(skillsText), learningGoals: parseList(goalsText), updatedAt: serverTimestamp() };
    try {
      await updateDoc(doc(db, "users", user.uid), update);
      setProfile((current) => current ? { ...current, ...update } : current);
      setNotice("Profile saved.");
    } catch (saveError) { setError(getAuthErrorMessage(saveError)); }
    finally { setSaving(false); }
  }

  async function saveListing(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || profile?.role === "admin") return;
    const form = new FormData(event.currentTarget);
    const selectedFile = form.get("coverImage");
    const coverFile = selectedFile instanceof File && selectedFile.name ? selectedFile : null;
    if (coverFile && !IMAGE_UPLOAD_TYPES.some((type) => type === coverFile.type)) {
      setError("Choose a JPEG, PNG, or WebP listing image.");
      return;
    }
    if (coverFile && (coverFile.size === 0 || coverFile.size > MAX_IMAGE_UPLOAD_BYTES)) {
      setError("Choose a listing image up to 5 MiB.");
      return;
    }
    const durationMinutes = Number(form.get("durationMinutes"));
    if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 480) {
      setError("Session duration must be a whole number between 15 and 480 minutes.");
      return;
    }
    const removeCover = form.get("removeCoverImage") === "on";
    setSaving(true); setError(null);
    try {
      const imageURL = coverFile
        ? await uploadImageToCloudinary(coverFile)
        : removeCover ? null : editing?.imageURL ?? null;
      const data = {
        ownerId: user.uid,
        ownerName: profile?.displayName || user.displayName || "Skill Swap member",
        title: String(form.get("title") ?? "").trim(),
        description: String(form.get("description") ?? "").trim(),
        category: String(form.get("category") ?? "Other"),
        imageURL,
        level: String(form.get("level") ?? "beginner") as SkillLevel,
        tags: parseList(String(form.get("tags") ?? "")),
        status: editing?.status ?? "active",
        durationMinutes,
        updatedAt: serverTimestamp(),
      };
      if (editing) {
        await updateDoc(doc(db, "skills", editing.id), data);
        setListings((current) => current.map((item) => item.id === editing.id ? { ...item, ...data } : item));
        setNotice("Listing updated.");
      } else {
        const created = await addDoc(collection(db, "skills"), { ...data, requestCount: 0, createdAt: serverTimestamp() });
        setListings((current) => [{ id: created.id, ...data, createdAt: Timestamp.now() }, ...current]);
        setListingPage(0);
        setNotice("Listing published.");
      }
      setShowEditor(false); setEditing(null);
    } catch (saveError) { setError(getAuthErrorMessage(saveError)); }
    finally { setSaving(false); }
  }

  async function setListingStatus(listing: SkillListing, status: "active" | "paused") {
    try {
      await updateDoc(doc(db, "skills", listing.id), { status, updatedAt: serverTimestamp() });
      setListings((current) => current.map((item) => item.id === listing.id ? { ...item, status } : item));
      setNotice(status === "paused" ? "Listing paused." : "Listing is active again.");
      setError(null);
    } catch (updateError) { setError(getAuthErrorMessage(updateError)); }
  }

  async function removeListing(listing: SkillListing) {
    if (!window.confirm(`Delete “${listing.title}”? This cannot be undone.`)) return;
    try {
      await deleteDoc(doc(db, "skills", listing.id));
      setListings((current) => current.filter((item) => item.id !== listing.id));
      setNotice("Listing deleted."); setError(null);
    } catch (deleteError) { setError(getAuthErrorMessage(deleteError)); }
  }

  async function sendSwapRequest(listing: SkillListing, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || profile?.role === "admin" || sendingRequestFor) return;
    setSendingRequestFor(listing.id); setError(null); setNotice(null);
    try {
      const batch = writeBatch(db);
      const requestRef = doc(collection(db, "swapRequests"));
      const notificationRef = doc(collection(db, "notifications"));
      batch.set(requestRef, {
        fromUserId: user.uid,
        toUserId: listing.ownerId,
        skillId: listing.id,
        offeredSkillId: null,
        message: requestMessage.trim(),
        status: "pending",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(notificationRef, {
        recipientId: listing.ownerId,
        actorId: user.uid,
        requestId: requestRef.id,
        kind: "swap_request",
        read: false,
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      setOutgoingRequestPage(0);
      setRequestFormFor(null);
      setRequestMessage("");
      setNotice("Swap request sent.");
    } catch (requestError) { setError(getAuthErrorMessage(requestError)); }
    finally { setSendingRequestFor(null); }
  }

  async function updateSwapRequest(request: SwapRequest, status: "accepted" | "declined" | "cancelled") {
    if (!user || profile?.role === "admin" || processingRequestId) return;

    const offeredSkillId =
      status === "accepted" ? selectedOfferSkills[request.id] : undefined;

    if (status === "accepted" && !offeredSkillId) {
      setError("Choose one of the requester's active skills before accepting.");
      return;
    } 
    setProcessingRequestId(request.id); setError(null); setNotice(null);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, "swapRequests", request.id), {
        status,
        updatedAt: serverTimestamp(),
        ...(status === "accepted" ? {
          offeredSkillId,
          durationMinutes: listingDuration(listings.find((listing) => listing.id === request.skillId))
            + listingDuration(listings.find((listing) => listing.id === offeredSkillId)),
        } : {}),
      });
      if (status === "accepted" || status === "declined") {
        batch.set(doc(collection(db, "notifications")), {
          recipientId: request.fromUserId,
          actorId: user.uid,
          requestId: request.id,
          kind: status === "accepted" ? "swap_accepted" : "swap_declined",
          read: false,
          createdAt: serverTimestamp(),
        });
      }
      await batch.commit();
      setNotice(status === "accepted" ? "Swap request accepted." : status === "declined" ? "Swap request declined." : "Swap request cancelled.");
    } catch (requestError) { setError(getAuthErrorMessage(requestError)); }
    finally { setProcessingRequestId(null); }
  }

  async function sendCategoryRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = categoryRequestName.trim();
    if (!user || profile?.role === "admin" || sendingCategoryRequest) return;
    if (name.length < 2) {
      setError("Enter a category name with at least two characters.");
      return;
    }
    if (categories.some((categoryName) => categoryName.toLowerCase() === name.toLowerCase())) {
      setError("That category is already available.");
      return;
    }

    setSendingCategoryRequest(true);
    setError(null);
    setNotice(null);
    try {
      const adminsSnapshot = await getDocs(query(collection(db, "users"), where("role", "==", "admin")));
      const admins = adminsSnapshot.docs.filter((adminDoc) => adminDoc.data().status !== "suspended");
      if (admins.length === 0) {
        throw new Error("No active admin accounts were found. Your category request was not sent.");
      }

      const batch = writeBatch(db);
      const categoryRequestRef = doc(collection(db, "categoryRequests"));
      batch.set(categoryRequestRef, {
        requesterId: user.uid,
        requesterName: profile?.displayName || user.displayName || "Skill Swap member",
        name,
        reason: categoryRequestReason.trim(),
        status: "pending",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      admins.forEach((adminDoc) => {
        batch.set(doc(collection(db, "notifications")), {
          recipientId: adminDoc.id,
          actorId: user.uid,
          requestId: categoryRequestRef.id,
          kind: "category_request",
          read: false,
          createdAt: serverTimestamp(),
        });
      });
      await batch.commit();
      setCategoryRequestName("");
      setCategoryRequestReason("");
      setShowCategoryRequestForm(false);
      setNotice("Category request sent to the admin.");
    } catch (requestError) {
      setError(getAuthErrorMessage(requestError));
    } finally {
      setSendingCategoryRequest(false);
    }
  }

  async function openNotification(notification: AppNotification) {
    setError(null);
    try {
      if (!notification.read) {
        await updateDoc(doc(db, "notifications", notification.id), { read: true });
      }
      setNotificationsOpen(false);
      if (notification.kind === "category_request") {
        router.push("/admin");
      } else {
        setView("requests");
      }
    } catch (readError) {
      setError(getAuthErrorMessage(readError));
    }
  }

  async function markAllNotificationsRead() {
    const unreadNotifications = notifications.filter((notification) => !notification.read);
    if (!unreadNotifications.length) return;
    try {
      for (let offset = 0; offset < unreadNotifications.length; offset += 500) {
        const batch = writeBatch(db);
        unreadNotifications.slice(offset, offset + 500).forEach((notification) => {
          batch.update(doc(db, "notifications", notification.id), { read: true });
        });
        await batch.commit();
      }
      setNotice("Notifications marked as read.");
    } catch (readError) {
      setError(getAuthErrorMessage(readError));
    }
  }

  async function onToggleTheme() {
    try { await toggleTheme(); setNotice("Theme preference saved."); }
    catch { setNotice("Theme changed on this device. Account sync was unavailable."); }
  }

  async function onSignOut() {
    setSigningOut(true); setError(null);
    try { await signOut(); router.replace("/"); }
    catch (signOutError) { setError(getAuthErrorMessage(signOutError)); setSigningOut(false); }
  }

  if (loading || !user || (loadingData && !profile)) {
    const loadingMessage = loading ? "Checking your session" : !user ? "Returning to sign in" : "Loading your dashboard";
    return <main className="dashboard-loading" role="status"><span className="loading-indicator" /><span>{loadingMessage}</span></main>;
  }
  const displayName = profile?.displayName || user.displayName || "there";
  const isAdmin = profile?.role === "admin";
  if (isAdmin) {
    return <main className="dashboard-loading" role="status"><span className="loading-indicator" /><span>Opening the admin portal</span></main>;
  }
  const navigationItems: View[] = ["discover", "listings", "requests", "schedule", "analytics", "profile"];

  return (
    <main className="dashboard-shell dashboard-nav-shell" data-theme={theme}>
      <header className="dashboard-header">
        <Link className="dashboard-brand" href="/dashboard"><SkillSwapLogo /></Link>
        <nav className="dashboard-nav" aria-label="Main navigation">
          {navigationItems.map((item) => <button key={item} className={view === item ? "dashboard-nav-item active" : "dashboard-nav-item"} type="button" onClick={() => { setView(item); setNotice(null); }}>{item === "listings" ? "My listings" : item === "requests" ? "Swap requests" : item === "schedule" ? "Schedule" : item === "analytics" ? "Analytics" : item === "discover" ? "Discover" : "Profile"}</button>)}
          <Link className="dashboard-nav-item" href="/rankings">Rankings</Link>
          <Link className="dashboard-nav-item" href="/subscription">Plans</Link>
          {isAdmin && <Link className="dashboard-nav-item admin-nav-link" href="/admin">Admin panel</Link>}
        </nav>
        <div className="dashboard-header-actions">
          <div className="notification-control">
            <button className="notification-toggle" type="button" aria-label={`Notifications${unreadNotificationCount ? `, ${unreadNotificationCount} unread` : ""}`} aria-expanded={notificationsOpen} onClick={() => setNotificationsOpen((open) => !open)}>
              <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg>
              {unreadNotificationCount > 0 && <span className="notification-count">{unreadNotificationCount > 99 ? "99+" : unreadNotificationCount}</span>}
            </button>
            {notificationsOpen && <section className="notification-popover" aria-label="Notifications">
              <div className="notification-popover-heading"><strong>Notifications</strong>{unreadNotificationCount > 0 && <button className="text-action" type="button" onClick={() => void markAllNotificationsRead()}>Mark all read</button>}</div>
              {notificationError ? <p className="notification-empty" role="alert">{notificationError}</p> : notifications.length ? <><ul className="notification-list">{visibleNotifications.map((notification) => <li key={notification.id}><button className={`notification-item${notification.read ? "" : " unread"}`} type="button" onClick={() => void openNotification(notification)}><span className="notification-dot" aria-hidden="true" /><span>{notificationMessage(notification)}</span></button></li>)}</ul><DashboardPagination page={currentNotificationPage} pageSize={NOTIFICATION_PAGE_SIZE} total={notifications.length} onPageChange={setNotificationPage} /></> : <p className="notification-empty">You’re all caught up.</p>}
            </section>}
          </div>
          <button className="theme-toggle" type="button" onClick={onToggleTheme} aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`} title={`Switch to ${theme === "light" ? "dark" : "light"} mode`}><span aria-hidden="true">{theme === "light" ? "◐" : "☀"}</span></button>
          <Link className="dashboard-account-link" href="/account" aria-label="Edit your profile">
            <ProfileAvatar name={displayName} photoURL={profile?.photoURL ?? user.photoURL} className="profile-avatar dashboard-header-avatar" />
            <span><strong>{displayName}</strong><small>Edit profile</small></span>
          </Link>
          <button className="dashboard-signout" type="button" onClick={onSignOut} disabled={signingOut}>{signingOut ? "Signing out..." : "Sign out"}</button>
        </div>
      </header>
      <div className="dashboard-main">
        <section className="dashboard-welcome"><p className="dashboard-eyebrow">YOUR SKILL SWAP</p><h1>{view === "discover" ? isAdmin ? "Explore community skills." : "Find your next exchange." : view === "listings" ? "Share what you know." : view === "requests" ? "Make an exchange happen." : view === "schedule" ? "See your scheduled swaps." : view === "analytics" ? "Your activity at a glance." : `Welcome, ${displayName}.`}</h1><h2 className="dashboard-welcome-test">testing production!</h2><p>{view === "discover" ? isAdmin ? "Browse skills shared by your community." : "Explore practical skills shared by your community." : view === "listings" ? "Create clear offers and keep your listings up to date." : view === "requests" ? "Track the requests you send and the offers you receive." : view === "schedule" ? "Check the confirmed time, duration, and meeting details for your exchanges." : view === "analytics" ? "Review your listings, swap requests, and activity over the last six months." : "A good exchange starts with a little context about you."}</p></section>
        {error && <p className="dashboard-message dashboard-error" role="alert">{error}</p>}{notice && <p className="dashboard-message dashboard-notice" role="status">{notice}</p>}

        {view === "profile" && <section className="profile-counter-grid" aria-label="Your community activity">
          <article className="analytics-stat"><span>Completed exchanges</span><strong>{profile?.completedExchangeCount ?? 0}</strong></article>
          <article className="analytics-stat"><span>Requests sent</span><strong>{profile?.sentRequestCount ?? outgoingRequests.length}</strong></article>
          <article className="analytics-stat"><span>Requests received</span><strong>{profile?.receivedRequestCount ?? incomingRequests.length}</strong></article>
        </section>}
        {view === "profile" && <div className="profile-enhancements"><CommunityRankings /><IdVerificationForm /></div>}

        {view === "discover" && <section aria-label="Discover skills">
          <div className="discover-tools"><label className="search-field"><span className="search-icon" aria-hidden="true">⌕</span><span className="visually-hidden">Search skills, tags, or people</span><input value={search} onChange={(event) => { setSearch(event.target.value); setDiscoveryPage(0); }} placeholder="Search skills, tags, or people" /></label><label className="category-filter"><span className="visually-hidden">Filter by category</span><select value={category} onChange={(event) => { setCategory(event.target.value); setDiscoveryPage(0); }}><option>All categories</option>{categories.map((item) => <option key={item}>{item}</option>)}</select></label><label className="category-filter"><span className="visually-hidden">Sort listings</span><select value={discoverySort} onChange={(event) => { setDiscoverySort(event.target.value as typeof discoverySort); setDiscoveryPage(0); }}><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="popular">Most requested</option><option value="title">Title A–Z</option></select></label>{!isAdmin && <button className="primary-action" type="button" onClick={() => { setEditing(null); setShowEditor(true); setView("listings"); }}><span aria-hidden="true">＋</span> Offer a skill</button>}</div>
          {!isAdmin && <div className="category-request-entry"><button className="text-action" type="button" onClick={() => setShowCategoryRequestForm((shown) => !shown)}>{showCategoryRequestForm ? "Close category request" : "Request a category"}</button></div>}
          {!isAdmin && showCategoryRequestForm && <form className="skill-editor category-request-form" onSubmit={(event) => void sendCategoryRequest(event)}><h2>Suggest a category</h2><label className="dashboard-field"><span>Category name</span><input value={categoryRequestName} onChange={(event) => setCategoryRequestName(event.target.value)} minLength={2} maxLength={40} required placeholder="e.g. Gardening" /></label><label className="dashboard-field"><span>Why should we add it? <small>Optional</small></span><textarea value={categoryRequestReason} onChange={(event) => setCategoryRequestReason(event.target.value)} maxLength={500} rows={3} placeholder="Tell the admin what skills this category would cover." /></label><div className="editor-actions"><button className="primary-action" type="submit" disabled={sendingCategoryRequest}>{sendingCategoryRequest ? "Sending..." : "Send category request"}</button></div></form>}
          <div className="results-heading"><h2>Community skills</h2><span>{loadingData ? "Loading..." : `${discoveredListings.length} ${discoveredListings.length === 1 ? "listing" : "listings"}`}</span></div>
          {loadingData ? <div className="empty-state">Loading skills...</div> : discoveredListings.length ? <>
            <div className="skill-grid">{visibleDiscoveredListings.map((listing, index) => {
              const previousRequest = !isAdmin && outgoingRequests.find((request) =>
                request.skillId === listing.id && (request.status === "pending" || request.status === "accepted"));
              const requestFormOpen = requestFormFor === listing.id;
              const listingStatus = listingAvailabilityStatus(listing, ongoingListingIds);
              return <article className="skill-card" key={listing.id} style={{ animationDelay: `${Math.min(index * 45, 270)}ms` }}>
                <SkillListingImage category={listing.category} title={listing.title} imageURL={listing.imageURL} />
                <div className="skill-card-topline"><span className="skill-category">{listing.category}</span><span className="skill-level">{listing.level}</span></div>
                <h3>{listing.title}</h3>
                <p className="skill-description">{listing.description || "This member is happy to share what they know."}</p>
                <p className="skill-listing-meta">{listingDuration(listing)} minutes</p>
                {listing.tags.length > 0 && <div className="skill-tags">{listing.tags.slice(0, 4).map((tag) => <span key={tag}>{tag}</span>)}</div>}
                <div className="skill-card-footer">
                  <Link href={`/profile/${listing.ownerId}`} className="listing-owner">
                    <span className="mini-avatar">{listing.ownerName.slice(0, 1).toUpperCase()}</span><span>{listing.ownerName}</span>
                  </Link>
                  <span className={`listing-status${listingStatus === "Ongoing swap" ? " ongoing" : ""}`}>
                    {listingStatus} · {listing.requestCount ?? 0} requests
                  </span>
                </div>
                {!isAdmin && listing.ownerId !== user?.uid && <Link className="admin-text-button listing-report-link" href={`/report/listing/${encodeURIComponent(listing.id)}`}>Report listing</Link>}
                {!isAdmin && (previousRequest
                  ? <p className="request-existing-status">{previousRequest.status === "accepted" ? "Ongoing swap" : `Request ${previousRequest.status}`}</p>
                  : requestFormOpen
                    ? <form className="swap-request-form" onSubmit={(event) => void sendSwapRequest(listing, event)}>
                      <label className="dashboard-field"><span>Message <small>Optional</small></span><textarea value={requestMessage} onChange={(event) => setRequestMessage(event.target.value)} maxLength={500} rows={3} placeholder="What would you like to learn?" /></label>
                      <div className="editor-actions">
                        <button className="secondary-action" type="button" onClick={() => { setRequestFormFor(null); setRequestMessage(""); }}>Cancel</button>
                        <button className="primary-action" type="submit" disabled={sendingRequestFor !== null}>{sendingRequestFor === listing.id ? "Sending..." : "Send request"}</button>
                      </div>
                    </form>
                    : <button className="secondary-action request-start" type="button" disabled={loadingRequests} onClick={() => { setRequestFormFor(listing.id); setRequestMessage(""); }}>
                      {loadingRequests ? "Loading requests..." : outgoingRequests.some((request) => request.skillId === listing.id && request.status === "declined") ? "Request again" : "Request a swap"}
                    </button>)}
              </article>;
            })}</div>
            <div className="discovery-pagination">
              <span>{currentDiscoveryPage * DISCOVERY_PAGE_SIZE + 1}–{Math.min((currentDiscoveryPage + 1) * DISCOVERY_PAGE_SIZE, discoveredListings.length)} of {discoveredListings.length}</span>
              <div>
                <button className="secondary-action" type="button" disabled={currentDiscoveryPage === 0} onClick={() => setDiscoveryPage(Math.max(0, currentDiscoveryPage - 1))}>Previous</button>
                <button className="secondary-action" type="button" disabled={currentDiscoveryPage >= discoveryPageCount - 1} onClick={() => setDiscoveryPage(Math.min(discoveryPageCount - 1, currentDiscoveryPage + 1))}>Next</button>
              </div>
            </div>
          </> : <div className="empty-state"><strong>No matching skills yet.</strong><span>{isAdmin ? "Try another search or category filter." : "Try another search, or be the first to share a skill."}</span></div>}
        </section>}

        {view === "requests" && <section className="swap-requests-view" aria-label="Swap requests">
          {loadingRequests ? <div className="empty-state">Loading swap requests...</div> : requestLoadError ? <div className="empty-state" role="alert"><strong>Requests are unavailable.</strong><span>{requestLoadError}</span></div> : <>
            <section className="request-group" aria-labelledby="incoming-requests-heading"><div className="results-heading"><h2 id="incoming-requests-heading">Received</h2><span>{incomingRequests.length} {incomingRequests.length === 1 ? "request" : "requests"}</span><label className="category-filter"><span className="visually-hidden">Sort received requests</span><select value={incomingRequestSort} onChange={(event) => { setIncomingRequestSort(event.target.value as typeof incomingRequestSort); setIncomingRequestPage(0); }}><option value="newest">Latest first</option><option value="oldest">Oldest first</option></select></label></div>
              {incomingRequests.length ? <><div className="request-list">{visibleIncomingRequests.map((request) => {
                const requesterSkills = listings.filter((listing) => listing.ownerId === request.fromUserId && listing.status === "active");
                return <article className="request-card" key={request.id}>
                  <div className="request-card-heading">
                    <div><p className="dashboard-eyebrow">REQUEST RECEIVED</p><h3>{listings.find((listing) => listing.id === request.skillId)?.title ?? "Skill listing"}</h3></div>
                    <span className={`request-status ${request.status}`}>{request.status}</span>
                  </div>
                  <p className="request-participant">From a <Link href={`/profile/${request.fromUserId}`}>community member</Link></p>
                  <RequestExchangeDetails request={request} listings={listings} direction="received" />
                  {(request.status === "accepted" || request.status === "completed") && <p className="request-schedule-details">{requestScheduleSummary(request)}</p>}
                  {request.message && <p className="request-message">{request.message}</p>}
                  {(request.status === "accepted" || request.status === "completed") && <ExchangeWorkspace requestId={request.id} currentUserId={user.uid} otherUserId={request.fromUserId} requestStatus={request.status} />}
                  {request.status === "pending" && <>
                    <label className="dashboard-field request-offer-field">
                      <span>Choose a skill from the requester</span>
                      <select value={selectedOfferSkills[request.id] ?? ""} onChange={(event) => setSelectedOfferSkills((current) => ({ ...current, [request.id]: event.target.value }))} required>
                        <option value="">Select an active skill</option>
                        {requesterSkills.map((skill) => <option key={skill.id} value={skill.id}>{skill.title}</option>)}
                      </select>
                    </label>
                    <div className="request-actions">
                      <button className="secondary-action" type="button" disabled={processingRequestId !== null} onClick={() => void updateSwapRequest(request, "declined")}>Decline</button>
                      <button className="primary-action" type="button" disabled={processingRequestId !== null || requesterSkills.length === 0 || !selectedOfferSkills[request.id]} onClick={() => void updateSwapRequest(request, "accepted")}>{processingRequestId === request.id ? "Saving..." : "Accept"}</button>
                    </div>
                    {requesterSkills.length === 0 && <p className="request-existing-status">The requester has no active skill listings to select, so this request cannot be accepted.</p>}
                  </>}
                </article>;
              })}</div><DashboardPagination page={currentIncomingRequestPage} pageSize={DISCOVERY_PAGE_SIZE} total={incomingRequests.length} onPageChange={setIncomingRequestPage} /></> : <div className="empty-state"><strong>No requests received.</strong><span>When someone requests one of your skills, it will appear here.</span></div>}
            </section>
            <section className="request-group" aria-labelledby="outgoing-requests-heading"><div className="results-heading"><h2 id="outgoing-requests-heading">Sent</h2><span>{outgoingRequests.length} {outgoingRequests.length === 1 ? "request" : "requests"}</span><label className="category-filter"><span className="visually-hidden">Sort sent requests</span><select value={outgoingRequestSort} onChange={(event) => { setOutgoingRequestSort(event.target.value as typeof outgoingRequestSort); setOutgoingRequestPage(0); }}><option value="newest">Latest first</option><option value="oldest">Oldest first</option></select></label></div>
              {outgoingRequests.length ? <><div className="request-list">{visibleOutgoingRequests.map((request) => <article className="request-card" key={request.id}>
                <div className="request-card-heading">
                  <div><p className="dashboard-eyebrow">REQUEST SENT</p><h3>{listings.find((listing) => listing.id === request.skillId)?.title ?? "Skill listing"}</h3></div>
                  <span className={`request-status ${request.status}`}>{request.status}</span>
                </div>
                <p className="request-participant">To a <Link href={`/profile/${request.toUserId}`}>community member</Link></p>
                <RequestExchangeDetails request={request} listings={listings} direction="sent" />
                {(request.status === "accepted" || request.status === "completed") && <p className="request-schedule-details">{requestScheduleSummary(request)}</p>}
                {request.message && <p className="request-message">{request.message}</p>}
                {(request.status === "accepted" || request.status === "completed") && <ExchangeWorkspace requestId={request.id} currentUserId={user.uid} otherUserId={request.toUserId} requestStatus={request.status} />}
                {request.status === "pending" && <div className="request-actions"><button className="secondary-action destructive-action" type="button" disabled={processingRequestId !== null} onClick={() => void updateSwapRequest(request, "cancelled")}>{processingRequestId === request.id ? "Saving..." : "Cancel request"}</button></div>}
              </article>)}</div><DashboardPagination page={currentOutgoingRequestPage} pageSize={DISCOVERY_PAGE_SIZE} total={outgoingRequests.length} onPageChange={setOutgoingRequestPage} /></> : <div className="empty-state"><strong>No requests sent.</strong><span>Explore the community and request a skill to get started.</span></div>}
            </section>
          </>}
        </section>}

        {view === "schedule" && !isAdmin && <section className="swap-requests-view" aria-label="Scheduled swaps">
          {loadingRequests ? <div className="empty-state" role="status">Loading scheduled swaps...</div> : requestLoadError ? <div className="empty-state" role="alert"><strong>Scheduled swaps are unavailable.</strong><span>{requestLoadError}</span></div> : <>
            {calendarMonth && <section className="schedule-calendar" aria-labelledby="schedule-calendar-heading">
              <div className="schedule-calendar-header">
                <div>
                  <h2 id="schedule-calendar-heading">Calendar</h2>
                  <p>Times are shown in your local time zone.</p>
                </div>
                <div className="schedule-calendar-controls">
                  <button className="secondary-action" type="button" aria-label="Previous month" onClick={() => {
                    const previous = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - 1, 1);
                    setCalendarMonth(previous);
                    setSelectedCalendarDay(calendarDateKey(previous));
                  }}>‹</button>
                  <strong>{new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(calendarMonth)}</strong>
                  <button className="secondary-action" type="button" aria-label="Next month" onClick={() => {
                    const next = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1);
                    setCalendarMonth(next);
                    setSelectedCalendarDay(calendarDateKey(next));
                  }}>›</button>
                  <button className="text-action" type="button" onClick={() => {
                    const today = new Date();
                    setCalendarMonth(new Date(today.getFullYear(), today.getMonth(), 1));
                    setSelectedCalendarDay(calendarDateKey(today));
                    setCurrentTime(today.getTime());
                  }}>Today</button>
                </div>
              </div>
              <div className="schedule-calendar-grid" role="group" aria-label="Calendar days">
                {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((weekday) =>
                  <span className="schedule-calendar-weekday" key={weekday}>{weekday}</span>)}
                {calendarDates.map((date) => {
                  const dateKey = calendarDateKey(date);
                  const daySwaps = calendarEventsByDate.get(dateKey) ?? [];
                  const isCurrentMonth = date.getMonth() === calendarMonth.getMonth();
                  const isSelected = dateKey === selectedCalendarDay;
                  return <button
                    className={`schedule-calendar-day${isCurrentMonth ? "" : " outside-month"}${isSelected ? " selected" : ""}${daySwaps.length ? " has-swaps" : ""}`}
                    type="button"
                    key={dateKey}
                    aria-label={`${date.toLocaleDateString(undefined, { dateStyle: "full" })}${daySwaps.length ? `, ${daySwaps.length} scheduled ${daySwaps.length === 1 ? "swap" : "swaps"}` : ", no scheduled swaps"}`}
                    aria-pressed={isSelected}
                    onClick={() => {
                      setSelectedCalendarDay(dateKey);
                      if (!isCurrentMonth) setCalendarMonth(new Date(date.getFullYear(), date.getMonth(), 1));
                    }}
                  >
                    <span className="schedule-calendar-day-number">{date.getDate()}</span>
                    {daySwaps.length > 0 && <span className="schedule-calendar-count">{daySwaps.length} {daySwaps.length === 1 ? "swap" : "swaps"}</span>}
                  </button>;
                })}
              </div>
              {scheduledSwaps.length > 0 && selectedCalendarDate && <section className="request-group schedule-calendar-selection" aria-labelledby="selected-schedule-day-heading">
                <div className="results-heading"><h2 id="selected-schedule-day-heading">{selectedCalendarDate.toLocaleDateString(undefined, { dateStyle: "full" })}</h2></div>
                {selectedDaySwaps.length ? <div className="request-list">{selectedDaySwaps.map((request) =>
                  <ScheduledSwapCard key={request.id} request={request} listings={listings} currentUserId={user.uid} currentTime={currentTime} />)}</div> : <p className="schedule-calendar-empty">No scheduled swaps on this day.</p>}
              </section>}
            </section>}
            {scheduledSwaps.length ? <>
              {upcomingScheduledSwaps.length > 0 && <section className="request-group" aria-labelledby="upcoming-swaps-heading">
                <div className="results-heading"><h2 id="upcoming-swaps-heading">Upcoming</h2><span>{upcomingScheduledSwaps.length} {upcomingScheduledSwaps.length === 1 ? "swap" : "swaps"}</span></div>
                <div className="request-list">{upcomingScheduledSwaps.map((request) =>
                  <ScheduledSwapCard key={request.id} request={request} listings={listings} currentUserId={user.uid} currentTime={currentTime} />)}</div>
              </section>}
              {pastScheduledSwaps.length > 0 && <section className="request-group" aria-labelledby="past-swaps-heading">
                <div className="results-heading"><h2 id="past-swaps-heading">Past</h2><span>{pastScheduledSwaps.length} {pastScheduledSwaps.length === 1 ? "swap" : "swaps"}</span></div>
                <div className="request-list">{pastScheduledSwaps.map((request) =>
                  <ScheduledSwapCard key={request.id} request={request} listings={listings} currentUserId={user.uid} currentTime={currentTime} />)}</div>
              </section>}
            </> : <div className="empty-state"><strong>No scheduled swaps yet.</strong><span>Confirmed swap times will appear here.</span></div>}
          </>}
        </section>}

        {view === "analytics" && !isAdmin && <section className="personal-analytics" aria-labelledby="personal-analytics-heading">
          <div className="analytics-heading"><div><p className="dashboard-eyebrow">YOUR ANALYTICS</p><h2 id="personal-analytics-heading">Your skill swap activity</h2></div><span>Monthly activity · last 6 months</span></div>
          <div className="analytics-stats">
            <article className="analytics-stat"><span>Active listings</span><strong>{myListings.filter((listing) => listing.status === "active").length}</strong><small>{myListings.length} listings total</small></article>
            <article className="analytics-stat"><span>Requests received</span><strong>{incomingRequests.length}</strong><small>{incomingRequests.filter((request) => request.status === "pending").length} awaiting your response</small></article>
            <article className="analytics-stat"><span>Requests sent</span><strong>{outgoingRequests.length}</strong><small>{outgoingRequests.filter((request) => request.status === "pending").length} awaiting a response</small></article>
            <article className="analytics-stat"><span>Acceptance rate</span><strong>{acceptanceRate}%</strong><small>{acceptedSwaps} accepted of {decidedSwaps} decided</small></article>
          </div>
          {loadingRequests ? <div className="empty-state" role="status">Loading your swap activity...</div> : requestLoadError ? <div className="empty-state" role="alert"><strong>Swap analytics are unavailable.</strong><span>{requestLoadError}</span></div> : <div className="analytics-panels">
            <section className="analytics-panel" aria-label="Your monthly activity">
              <h3>Monthly activity</h3>
              <div className="analytics-legend"><span><i className="analytics-key listings" />Listings</span><span><i className="analytics-key swaps" />Swap requests</span></div>
              <div className="analytics-chart" role="img" aria-label="Your monthly skill listings and swap requests">
                {personalMonthlyActivity.map((month) => <div className="analytics-month" key={month.key}>
                  <div className="analytics-bars">
                    <span className="analytics-bar listings" style={{ height: `${(month.newListings / maxPersonalActivity) * 100}%` }} title={`${month.newListings} listings`} />
                    <span className="analytics-bar swaps" style={{ height: `${(month.swapRequests / maxPersonalActivity) * 100}%` }} title={`${month.swapRequests} swap requests`} />
                  </div>
                  <span className="analytics-month-label">{month.label}</span>
                </div>)}
              </div>
            </section>
            <section className="analytics-panel" aria-label="Your active listing categories">
              <h3>Active listing categories</h3>
              {personalCategories.length ? <div className="analytics-category-list">{personalCategories.map(([name, count]) => <div className="analytics-category-row" key={name}>
                <div><span>{name}</span><strong>{count}</strong></div>
                <span className="analytics-track"><span style={{ width: `${(count / maxPersonalCategory) * 100}%` }} /></span>
              </div>)}</div> : <p className="analytics-empty">Publish an active skill listing to see your category breakdown.</p>}
            </section>
          </div>}
        </section>}

        {view === "listings" && !isAdmin && <section aria-label="Manage your skill listings"><div className="section-toolbar"><div><h2>Your listings</h2><p>{myListings.length} total · {myListings.filter((item) => item.status === "active").length} active</p></div><div className="admin-row-actions"><label className="category-filter"><span className="visually-hidden">Sort your listings</span><select value={listingSort} onChange={(event) => { setListingSort(event.target.value as typeof listingSort); setListingPage(0); }}><option value="newest">Latest first</option><option value="oldest">Oldest first</option></select></label>{!showEditor && <button className="primary-action" type="button" onClick={() => { setEditing(null); setShowEditor(true); }}>＋ New listing</button>}</div></div>
          {showEditor && <form className="skill-editor" onSubmit={saveListing}><div className="editor-heading"><div><p className="dashboard-eyebrow">{editing ? "EDIT LISTING" : "NEW LISTING"}</p><h2>{editing ? "Refine your offer" : "What can you teach?"}</h2></div><button className="icon-button" type="button" onClick={() => { setShowEditor(false); setEditing(null); }} aria-label="Close listing form">×</button></div><div className="editor-grid"><label className="dashboard-field"><span>Skill title</span><input name="title" defaultValue={editing?.title ?? ""} maxLength={70} placeholder="e.g. Beginner watercolor techniques" required /></label><label className="dashboard-field"><span>Category</span><select name="category" defaultValue={editing?.category ?? categories[0]}>{categories.map((item) => <option key={item}>{item}</option>)}</select></label><label className="dashboard-field"><span>Experience level</span><select name="level" defaultValue={editing?.level ?? "beginner"}><option value="beginner">Beginner friendly</option><option value="intermediate">Intermediate</option><option value="advanced">Advanced</option></select></label><label className="dashboard-field"><span>Duration <small>Minutes per session</small></span><input name="durationMinutes" type="number" min={15} max={480} step={1} defaultValue={listingDuration(editing ?? undefined)} required /></label><label className="dashboard-field"><span>Tags <small>Separate with commas</small></span><input name="tags" defaultValue={editing?.tags.join(", ") ?? ""} placeholder="remote, materials included" /></label><label className="dashboard-field editor-description"><span>Description</span><textarea name="description" defaultValue={editing?.description ?? ""} maxLength={500} placeholder="What will someone learn? What should they bring?" rows={4} /></label><div className="dashboard-field listing-image-upload"><label htmlFor="listing-cover-image">Cover image <small>Optional · JPG, PNG, WebP · up to 5 MiB</small></label><input id="listing-cover-image" name="coverImage" type="file" accept="image/jpeg,image/png,image/webp" />{editing?.imageURL && <label className="listing-image-remove"><input name="removeCoverImage" type="checkbox" /> Use category artwork instead</label>}</div></div><div className="editor-actions"><button className="secondary-action" type="button" onClick={() => { setShowEditor(false); setEditing(null); }}>Cancel</button><button className="primary-action" type="submit" disabled={saving}>{saving ? "Saving..." : editing ? "Save changes" : "Publish listing"}</button></div></form>}
          {loadingData ? <div className="empty-state">Loading your listings...</div> : myListings.length ? <>
            <div className="managed-listings">{visibleMyListings.map((listing) => {
              const availabilityStatus = listingAvailabilityStatus(listing, ongoingListingIds);
              const statusClass = availabilityStatus === "Ongoing swap" ? "ongoing" : listing.status;
              return <article className="managed-listing" key={listing.id}>
                <SkillListingImage category={listing.category} title={listing.title} imageURL={listing.imageURL} />
                <div className="managed-listing-copy">
                  <span className={`status-dot ${statusClass}`} />
                  <span className="managed-category">{listing.category} · {availabilityStatus}</span>
                  <h3>{listing.title}</h3>
                  <p>{listing.description || "No description added."}</p>
                  <p className="skill-listing-meta">{listingDuration(listing)} minutes</p>
                </div>
                <div className="managed-listing-actions">
                  <button className="text-action" type="button" onClick={() => { setEditing(listing); setShowEditor(true); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Edit</button>
                  <button className="text-action" type="button" onClick={() => setListingStatus(listing, listing.status === "paused" ? "active" : "paused")}>{listing.status === "paused" ? "Resume" : "Pause"}</button>
                  <button className="text-action destructive-action" type="button" onClick={() => removeListing(listing)}>Delete</button>
                </div>
              </article>;
            })}</div>
            <DashboardPagination page={currentListingPage} pageSize={DISCOVERY_PAGE_SIZE} total={myListings.length} onPageChange={setListingPage} />
          </> : !showEditor ? <div className="empty-state"><strong>Your first listing starts here.</strong><span>Share a skill you enjoy teaching and help someone take their next step.</span><button className="primary-action" type="button" onClick={() => setShowEditor(true)}>＋ Create a listing</button></div> : null}
        </section>}

        {view === "profile" && <div className="profile-view-grid"><section className="profile-editor dashboard-card"><div className="dashboard-card-heading"><div><p className="dashboard-eyebrow">YOUR PROFILE</p><h2>A little about you</h2></div><ProfileAvatar name={displayName} photoURL={profile?.photoURL ?? user.photoURL} className="profile-avatar" /></div><p className="profile-account-edit"><Link href="/account">Edit your name or profile picture</Link></p>{loadingData ? <div className="profile-loading" role="status">Loading your profile...</div> : <form className="profile-form" onSubmit={saveProfile}><label className="dashboard-field"><span>Display name</span><input value={profile?.displayName ?? user.displayName ?? ""} readOnly /></label><label className="dashboard-field"><span>Bio</span><textarea value={bio} onChange={(event) => setBio(event.target.value)} maxLength={280} placeholder="What do you enjoy teaching or learning?" rows={4} /><small className="field-count">{bio.length}/280</small></label><label className="dashboard-field"><span>Skills you can teach <small>Separate with commas</small></span><input value={skillsText} onChange={(event) => setSkillsText(event.target.value)} placeholder="Guitar, Excel, Spanish" /></label><label className="dashboard-field"><span>Skills you want to learn <small>Separate with commas</small></span><input value={goalsText} onChange={(event) => setGoalsText(event.target.value)} placeholder="Pottery, public speaking" /></label><button className="primary-action profile-save" type="submit" disabled={saving || loadingData}>{saving ? "Saving..." : "Save profile"}</button></form>}</section><aside className="profile-summary"><div className="profile-summary-head"><ProfileAvatar name={displayName} photoURL={profile?.photoURL ?? user.photoURL} className="profile-avatar large" /><h2>{displayName}</h2><p>{user.email}</p></div><div className="profile-summary-stats"><div><strong>{myListings.filter((item) => item.status === "active").length}</strong><span>Active listings</span></div><div><strong>{profile?.ratingCount ? profile.rating?.toFixed(1) ?? "0.0" : "New"}</strong><span>Community rating</span></div></div><div className="profile-summary-section"><p className="dashboard-eyebrow">SKILLS I OFFER</p><div className="profile-chips">{parseList(skillsText).length ? parseList(skillsText).map((skill) => <span key={skill}>{skill}</span>) : <p>Add a few skills to introduce yourself.</p>}</div></div><div className="profile-summary-section"><p className="dashboard-eyebrow">LOOKING TO LEARN</p><div className="profile-chips learning-chips">{parseList(goalsText).length ? parseList(goalsText).map((goal) => <span key={goal}>{goal}</span>) : <p>What would you like to learn next?</p>}</div></div></aside></div>}
      </div>
    </main>
  );
}