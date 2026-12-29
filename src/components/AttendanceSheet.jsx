import React, { useEffect, useState, useMemo, useRef } from "react";
import "./AttendanceSheet.css";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import { toPng } from "html-to-image";
import XLSX from "xlsx-js-style";
import { FaEdit, FaSave, FaTimes } from "react-icons/fa";
import { calculateWorkingDays } from "../utils/workingDays";
import EditTimeCards from "./EditTimeCards";

const calculateTimeDifference = (startTime, endTime) => {
  if (!startTime || !endTime || startTime === "N/A" || endTime === "N/A")
    return "00:00";
  const startMins = timeToMinutes(startTime);
  const endMins = timeToMinutes(endTime);
  return minutesToHoursMinutes(endMins - startMins);
};

const calculateNetWorkingHours = (inTime, outTime, lunchOut, lunchIn) => {
  if (!inTime || !outTime || inTime === "N/A" || outTime === "N/A")
    return "00:00";
  const inMins = timeToMinutes(inTime);
  const outMins = timeToMinutes(outTime);
  let lunchMins = 0;
  if (lunchOut && lunchIn && lunchOut !== "N/A" && lunchIn !== "N/A") {
    const lOut = timeToMinutes(lunchOut);
    const lIn = timeToMinutes(lunchIn);
    if (lIn > lOut) lunchMins = lIn - lOut;
  }
  return minutesToHoursMinutes(outMins - inMins - lunchMins);
};
const computeGrossHours = (lunchHours, workingHours) => {
  const lMins = timeToMinutes(lunchHours);
  const wMins = timeToMinutes(workingHours);
  return minutesToHoursMinutes(lMins + wMins);
};
const timeToMinutes = (timeStr) => {
  if (!timeStr || !/^\d{2}:\d{2}$/.test(timeStr)) return 0;
  const [hours, minutes] = timeStr.split(":").map(Number);
  return hours * 60 + minutes;
};

const minutesToHoursMinutes = (totalMinutes) => {
  if (isNaN(totalMinutes) || totalMinutes < 0) return "00:00";
  const hours = Math.floor(totalMinutes / 60);
  const minutes = Math.round(totalMinutes % 60);
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
};

// Holiday AND aa roju evaru punch cheyaledhu
const isHolidayOff = (r) => !!r.holidayName && !r.inTime && !r.outTime;


const ROWS_PER_IMAGE = 40;
const AttendanceSheet = () => {
  const API_BASE = process.env.REACT_APP_API_URL || "http://localhost:5000";
  const navigate = useNavigate();

  // --- States ---
  const [records, setRecords] = useState([]);
  const [festivalHolidays, setFestivalHolidays] = useState([]);
  const [staffRecords, setStaffRecords] = useState([]);
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedEmployees, setSelectedEmployees] = useState([]); // selected IDs
  const [employeeDropdownOpen, setEmployeeDropdownOpen] = useState(false);
  const [employeeSearch, setEmployeeSearch] = useState("");
  const employeeDropdownRef = useRef(null);
  const [selectedDate, setSelectedDate] = useState(""); // Specific Date Selection
  const [punchFilter, setPunchFilter] = useState("all");
  const [includeToday, setIncludeToday] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Default to Current Month and Year
  const now = new Date();
  const [selectedMonth, setSelectedMonth] = useState(now.getMonth() + 1);
  const [selectedYear, setSelectedYear] = useState(now.getFullYear());
  const [showModal, setShowModal] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [holidayData, setHolidayData] = useState({ date: "", name: "" });
  const [grossHoursLimit, setGrossHoursLimit] = useState("6");
  const [leaveColor, setLeaveColor] = useState(
    () => localStorage.getItem("exportLeaveColor") || "#26015b",
  );
  const [missingColor, setMissingColor] = useState(
    () => localStorage.getItem("exportMissingColor") || "#da0202",
  );

  useEffect(() => {
    localStorage.setItem("exportLeaveColor", leaveColor);
    localStorage.setItem("exportMissingColor", missingColor);
  }, [leaveColor, missingColor]);
  const [isGrossHoursFilterActive, setIsGrossHoursFilterActive] =
    useState(false);
  const [editingRecordKey, setEditingRecordKey] = useState(null);
  const [editingTimes, setEditingTimes] = useState({});
  const [editingRecord, setEditingRecord] = useState(null);
  const [addForm, setAddForm] = useState({ id: "", date: "" });
  const [savingRecordKey, setSavingRecordKey] = useState(null);
  const [historyStatus, setHistoryStatus] = useState("loading"); // loading | done | failed
  const [visibleCount, setVisibleCount] = useState(50);  // --- Auth Check ---
  const [imageExporting, setImageExporting] = useState(false);
  const imageChunkRefs = useRef([]);

  useEffect(() => {
    const isAuthenticated = localStorage.getItem("adminToken");
    if (!isAuthenticated) navigate("/admin-login");
  }, [navigate]);

  useEffect(() => {
    let cancelled = false;

    const getJson = async (url) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Request failed: ${url}`);
      return res.json();
    };

    const load = async () => {
      setLoading(true);
      setHistoryStatus("loading");

      const today = new Date();
      const monthStart = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-01`;

      // Staff + holidays chinnavi, parallel ga techukundam
      const staffPromise = getJson(`${API_BASE}/api/staffs`)
        .then((data) => {
          if (!cancelled) setStaffRecords(Array.isArray(data) ? data : []);
        })
        .catch((err) => {
          console.error("Staff fetch error:", err);
          if (!cancelled) setStaffRecords([]);
        });

      const holidaysPromise = getJson(`${API_BASE}/api/attendance/holidays/all`)
        .then((data) => {
          if (!cancelled) setFestivalHolidays(Array.isArray(data) ? data : []);
        })
        .catch((err) => {
          console.error("Festival holiday fetch error:", err);
          if (!cancelled) setFestivalHolidays([]);
        });

      // PHASE 1: current month nunchi (fast)
      try {
        const recent = await getJson(
          `${API_BASE}/api/attendance/all?from=${monthStart}`,
        );
        if (cancelled) return;
        setRecords(Array.isArray(recent) ? recent : []);
        await Promise.all([staffPromise, holidaysPromise]);
      } catch (err) {
        console.error("Fetch error:", err);
        if (!cancelled) {
          setError("Failed to load attendance data");
          setLoading(false);
        }
        return;
      }

      if (cancelled) return;
      setLoading(false); // table ventane kanipistundi

      // PHASE 2: motham history background lo
      try {
        const all = await getJson(`${API_BASE}/api/attendance/all`);
        if (cancelled) return;
        setRecords(Array.isArray(all) ? all : []);
        setHistoryStatus("done");
      } catch (err) {
        console.error("Full history fetch error:", err);
        if (!cancelled) setHistoryStatus("failed");
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [API_BASE]);

  const handleAddHoliday = async () => {
    if (!holidayData.date || !holidayData.name) {
      alert("Please fill both date and name");
      return;
    }
    try {
      await axios.post(
        `${API_BASE}/api/attendance/holidays/import`,
        holidayData,
      );
      alert("Festival Holiday Added!");
      setShowModal(false);
      setHolidayData({ date: "", name: "" });
      // Refresh list
      window.location.reload();
    } catch (err) {
      alert(err.response?.data?.error || "Error adding holiday");
    }
  };

  // --- Logic Helpers ---
  const formatDate = (dateString) => {
    const date = new Date(dateString);
    return isNaN(date) ? "" : date.toLocaleDateString("en-GB"); // DD/MM/YYYY
  };

  const getLeaveOrHoliday = (record) => {
    if (record.holidayName) return `Holiday - ${record.holidayName}`;
    if (record.leaveType) {
      if (
        record.halfDayReason &&
        (record.leaveType === "First Half Leave" ||
          record.leaveType === "Second Half Leave")
      ) {
        return `${record.leaveType} (${record.halfDayReason})`;
      }
      return record.leaveType;
    }
    return "N/A";
  };

  const isMissingTime = (value) => {
    if (value === null || value === undefined) return true;

    const normalizedValue = String(value).trim().toUpperCase();

    return (
      normalizedValue === "" ||
      normalizedValue === "N/A" ||
      normalizedValue === "—" ||
      normalizedValue === "-"
    );
  };

  const getRecordKey = (record) => `${record.id}_${record.date}`;

  const handleEditTimes = (record) => {
    setEditingRecord(record);
    setEditingRecordKey(getRecordKey(record));
    setEditingTimes({
      inTime: isMissingTime(record.inTime) ? "" : record.inTime,
      lunchOut: isMissingTime(record.lunchOut) ? "" : record.lunchOut,
      lunchIn: isMissingTime(record.lunchIn) ? "" : record.lunchIn,
      outTime: isMissingTime(record.outTime) ? "" : record.outTime,
      delayReason: record.delayReason || "",
      dailyLeaveType: record.dailyLeaveType || "",
      siteComments: record.siteComments || "",

    });
  };


  const handleAddEntry = (e) => {
    e.preventDefault();
    const { id, date } = addForm;
    if (date > new Date().toLocaleDateString("en-CA")) {
      alert("Entry cannot be made for a future date.");
      return;
    }
    const existing = records.find((r) => getRecordKey(r) === `${id}_${date}`);
    if (
      (existing?.leaveType || existing?.holidayName) &&
      !window.confirm("Leave/holiday exists on this date. Do you want to continue?")
    ) {
      return;
    }
    handleEditTimes(
      existing || {
        id,
        date,
        name: employeeOptions.find((x) => x.id === id)?.name,
        day: new Date(`${date}T00:00:00`).toLocaleDateString("en-US", { weekday: "long" }),
      },
    );
  };

  const handleSaveTimes = async (record) => {
    const recordKey = getRecordKey(record);
    setSavingRecordKey(recordKey);

    try {
      const response = await axios.patch(`${API_BASE}/api/attendance/time`, {
        id: record.id,
        date: record.date,
        name: record.name,
        day: record.day,
        ...editingTimes,
        delayReason:
          editingTimes.inTime > "09:15"
            ? editingTimes.delayReason || "Late Mark"
            : "",
        dailyLeaveType:
          editingTimes.outTime >= "18:00" && editingTimes.outTime !== record.outTime
            ? "Casual Type"
            : editingTimes.dailyLeaveType,
      });

      setRecords((previousRecords) => {
        const hasRecord = previousRecords.some(
          (item) => getRecordKey(item) === recordKey,
        );

        return hasRecord
          ? previousRecords.map((item) =>
            getRecordKey(item) === recordKey
              ? { ...item, ...response.data }
              : item,
          )
          : [...previousRecords, response.data];
      });
      setEditingRecordKey(null);
      setEditingTimes({});
    } catch (err) {
      alert(err.response?.data?.error || "Error updating attendance times");
    } finally {
      setSavingRecordKey(null);
    }
  };
  const getAttendanceMissingLabel = (record) => {
    const missingIn = isMissingTime(record.inTime);
    const missingOut = isMissingTime(record.outTime);

    if (missingIn && missingOut) {
      return "Both In Time & Out Time Missing";
    }

    if (missingIn) {
      return "In Time Missing";
    }

    if (missingOut) {
      return "Out Time Missing";
    }

    return "";
  };

  const isNoCategory = (record) => {
    const leaveType = String(record.leaveType ?? "")
      .trim()
      .toUpperCase();

    const emptyValues = ["", "N/A", "NA", "-", "—", "NONE", "NULL"];

    return emptyValues.includes(leaveType);
  };

  // Calculate the selected month's calendar and working days.
  const workingDaysSummary = useMemo(() => {
    return calculateWorkingDays(
      records,
      festivalHolidays,
      selectedMonth,
      selectedYear,
    );
  }, [records, festivalHolidays, selectedMonth, selectedYear]);
  // Generate missing attendance only from each employee's joining date.
  const missingAttendanceRecords = useMemo(() => {
    const attendanceMap = new Map();
    const holidayMap = new Set();
    const employeeMap = new Map();

    const toDateKey = (value) => {
      if (!value) return "";

      if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) {
        return value.slice(0, 10);
      }

      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return "";

      return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0"),
      ].join("-");
    };

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayKey = toDateKey(today);

    // 1. Build employees from the Staff collection.
    staffRecords.forEach((staff) => {
      if (!staff.id || !staff.onboardingDate) return;

      const joiningDate = toDateKey(staff.onboardingDate);
      if (!joiningDate) return;

      employeeMap.set(String(staff.id).trim(), {
        id: String(staff.id).trim(),
        name: staff.name || "",
        onboardingDate: joiningDate,
        status: staff.status || "Active Employee",
        inactivationDate: staff.inactivationDate || null,
      });
    });

    // 2. Index existing attendance by employee ID and date.
    records.forEach((record) => {
      const id = String(record.id || "").trim();
      const dateKey = toDateKey(record.date);

      if (!id || !dateKey) return;

      const key = `${id}_${dateKey}`;

      if (!attendanceMap.has(key)) {
        attendanceMap.set(key, []);
      }

      attendanceMap.get(key).push(record);

      if (record.holidayName) {
        holidayMap.add(dateKey);
      }
    });

    // 3. Add festival holidays.
    festivalHolidays.forEach((holiday) => {
      const dateKey = toDateKey(holiday.date);
      if (dateKey && holiday.name) {
        holidayMap.add(dateKey);
      }
    });

    // 4. Determine the date range to inspect.
    let datesToCheck = [];

    if (selectedDate) {
      datesToCheck = [selectedDate];
    } else if (selectedMonth && selectedYear) {
      const year = Number(selectedYear);
      const month = Number(selectedMonth);

      const daysInMonth = new Date(year, month, 0).getDate();

      for (let day = 1; day <= daysInMonth; day++) {
        datesToCheck.push(
          `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
        );
      }
    } else {
      // All Months / All Years: inspect dates from the earliest
      // employee joining date through today.
      const joiningDates = [...employeeMap.values()]
        .map((employee) => employee.onboardingDate)
        .sort();

      if (!joiningDates.length) return [];

      const firstDate = joiningDates[0];
      const start = new Date(`${firstDate}T00:00:00`);

      for (
        let date = new Date(start);
        toDateKey(date) <= todayKey;
        date.setDate(date.getDate() + 1)
      ) {
        datesToCheck.push(toDateKey(date));
      }
    }

    // 5. Generate missing attendance for working days.
    const missing = [];

    datesToCheck.forEach((dateKey) => {
      // Do not check future dates or today unless requested.
      if (dateKey > todayKey) return;
      if (dateKey === todayKey && !includeToday) return;

      // Exclude public/festival holidays.
      if (holidayMap.has(dateKey)) return;

      const date = new Date(`${dateKey}T00:00:00`);
      const day = date.getDate();

      // Exclude Sundays and second Saturdays.
      if (
        date.getDay() === 0 ||
        (date.getDay() === 6 && Math.ceil(day / 7) === 2)
      ) {
        return;
      }

      employeeMap.forEach((employee) => {
        // IMPORTANT: Never check attendance before joining.
        if (dateKey < employee.onboardingDate) return;

        // Exclude dates on/after the employee's inactivation date.
        if (
          employee.status.trim().toLowerCase() === "inactive employee" &&
          employee.inactivationDate
        ) {
          const inactiveDate = toDateKey(employee.inactivationDate);

          if (inactiveDate && dateKey >= inactiveDate) return;
        }

        const key = `${employee.id}_${dateKey}`;
        const employeeRecords = attendanceMap.get(key) || [];

        // Exclude leave and employee-specific holiday records.
        const hasLeaveOrHoliday = employeeRecords.some(
          (record) => record.holidayName || record.leaveType,
        );

        if (hasLeaveOrHoliday) return;

        // If any attendance punch exists, do not flag the day.
        const hasAnyPunch = employeeRecords.some(
          (record) =>
            !isMissingTime(record.inTime) || !isMissingTime(record.outTime),
        );

        if (hasAnyPunch) return;

        missing.push({
          ...(employeeRecords[0] || {}),
          id: employee.id,
          name: employee.name,
          date: dateKey,
          day: date.toLocaleDateString("en-US", {
            weekday: "long",
          }),
          inTime: null,
          outTime: null,
          missingAttendance: true,
        });
      });
    });

    return missing;
  }, [
    records,
    festivalHolidays,
    staffRecords,
    selectedMonth,
    selectedYear,
    selectedDate,
    includeToday,
  ]);

  // --- Filtering Logic (Search + Month + Year + DatePicker + Punch Filter) ---
  const filteredRecords = useMemo(() => {
    // Always use actual attendance records as the main source.
    // Add generated full-day missing attendance when requested.
    const sourceRecords =
      punchFilter === "missing-day"
        ? [...records, ...missingAttendanceRecords]
        : records;

    return sourceRecords.filter((record) => {
      const dateObj = new Date(record.date);
      const recMonth = dateObj.getMonth() + 1;
      const recYear = dateObj.getFullYear();

      // Keep existing Month / Year filters
      const monthMatch = !selectedMonth || recMonth === Number(selectedMonth);

      const yearMatch = !selectedYear || recYear === Number(selectedYear);

      // Keep Specific Date filter
      let datePickerMatch = true;

      if (selectedDate) {
        const selectedDateObj = new Date(`${selectedDate}T00:00:00`);

        datePickerMatch =
          selectedDateObj.toDateString() === dateObj.toDateString();
      }

      // Keep Employee Search
      const term = searchTerm.toLowerCase().trim();

      const idMatch = String(record.id || "")
        .toLowerCase()
        .includes(term);

      const nameMatch = String(record.name || "")
        .toLowerCase()
        .includes(term);

      // Category: include leaveType and dailyLeaveType
      // Category filter = ONLY leaveType
      const leaveTypeValue = String(record.leaveType ?? "").trim();

      const categoryMatch =
        selectedCategory === "all"
          ? true
          : selectedCategory === "N/A"
            ? isNoCategory(record)
            : selectedCategory === "C-off Leave"
              ? leaveTypeValue.toLowerCase().startsWith("c-off leave")
              : leaveTypeValue === selectedCategory;

      // Gross Hours
      let grossHoursMatch = true;

      if (isGrossHoursFilterActive && grossHoursLimit.trim() !== "") {
        const hasInTime = !isMissingTime(record.inTime);
        const hasOutTime = !isMissingTime(record.outTime);

        if (!hasInTime || !hasOutTime) {
          grossHoursMatch = false;
        } else {
          const lunchHours = calculateTimeDifference(
            record.lunchOut,
            record.lunchIn,
          );

          const workingHours = calculateNetWorkingHours(
            record.inTime,
            record.outTime,
            record.lunchOut,
            record.lunchIn,
          );

          const grossHours = computeGrossHours(lunchHours, workingHours);

          const [hours, minutes] = grossHours.split(":").map(Number);
          const grossTotalMinutes = hours * 60 + minutes;
          const grossLimitMinutes = Number(grossHoursLimit) * 60;

          grossHoursMatch =
            Number.isFinite(grossLimitMinutes) &&
            grossLimitMinutes >= 0 &&
            grossTotalMinutes <= grossLimitMinutes;
        }
      }

      // Missing In / Out / Full-day attendance
      let punchMatch = true;

      if (punchFilter !== "all") {
        const isHoliday = !!record.holidayName;

        const isLeave = !!record.leaveType;

        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const recordDate = new Date(record.date);
        recordDate.setHours(0, 0, 0, 0);

        const isToday = recordDate.getTime() === today.getTime();

        if (punchFilter === "missing-day") {
          const todayAllowed = includeToday || !isToday;

          punchMatch =
            todayAllowed &&
            (!!record.missingAttendance ||
              (!isHoliday &&
                !isLeave &&
                (isMissingTime(record.inTime) ||
                  isMissingTime(record.outTime))));
        } else if (isHoliday || isLeave) {
          punchMatch = false;
        } else {
          const missingIn = isMissingTime(record.inTime);
          const missingOut = isMissingTime(record.outTime);

          switch (punchFilter) {
            case "in":
              punchMatch = missingIn;
              break;

            case "out":
              punchMatch = (includeToday || !isToday) && missingOut;
              break;

            case "both":
              punchMatch =
                (includeToday || !isToday) && (missingIn || missingOut);
              break;

            default:
              punchMatch = true;
          }
        }
      }

      // Group 1: Attendance exceptions
      const attendanceGroupActive = punchFilter !== "all";
      const attendanceGroupMatch = attendanceGroupActive && punchMatch;

      // Group 2: Gross Hours + Category.
      // When both are selected, BOTH conditions must match.
      // -------------------------------
      // FILTER GROUPS
      // -------------------------------

      const grossFilterActive =
        isGrossHoursFilterActive && grossHoursLimit.trim() !== "";

      const categoryFilterActive = selectedCategory !== "all";

      // Attendance filter

      // Gross + Category are AND conditions
      let grossCategoryMatch = true;

      if (grossFilterActive) {
        grossCategoryMatch = grossCategoryMatch && grossHoursMatch;
      }

      if (categoryFilterActive) {
        grossCategoryMatch = grossCategoryMatch && categoryMatch;
      }

      // Final filter
      let combinedFilterMatch = true;

      // If Attendance filter is selected AND Gross/Category filters
      // are selected, preserve OR between the two groups.
      if (
        attendanceGroupActive &&
        (grossFilterActive || categoryFilterActive)
      ) {
        combinedFilterMatch = attendanceGroupMatch || grossCategoryMatch;
      } else if (attendanceGroupActive) {
        combinedFilterMatch = attendanceGroupMatch;
      } else if (grossFilterActive || categoryFilterActive) {
        combinedFilterMatch = grossCategoryMatch;
      }

      // Multiple employees selection (empty ante andaru)
      const employeeMatch =
        selectedEmployees.length === 0 ||
        selectedEmployees.includes(String(record.id || "").trim());

      return (
        monthMatch &&
        yearMatch &&
        datePickerMatch &&
        (idMatch || nameMatch) &&
        employeeMatch &&
        combinedFilterMatch
      );

    });
  }, [
    records,
    missingAttendanceRecords,
    selectedMonth,
    selectedYear,
    selectedDate,
    searchTerm,
    punchFilter,
    includeToday,
    grossHoursLimit,
    isGrossHoursFilterActive,
    selectedCategory,
    selectedEmployees,
  ]);
  // Filters maarinappudu malli first 50 nunchi start
  useEffect(() => {
    setVisibleCount(50);
  }, [
    selectedMonth,
    selectedYear,
    selectedDate,
    searchTerm,
    punchFilter,
    includeToday,
    isGrossHoursFilterActive,
    grossHoursLimit,
    selectedCategory,
    selectedEmployees,
  ]);

  // Migatha rows ni konchem konchem ga add cheyyadam
  useEffect(() => {
    if (visibleCount >= filteredRecords.length) return;
    const timer = setTimeout(() => setVisibleCount((c) => c * 2), 100);
    return () => clearTimeout(timer);
  }, [visibleCount, filteredRecords.length]);

  const exportToExcel = () => {
    const toKey = (v) => String(v || "").slice(0, 10);

    const sortedRecords = [...filteredRecords].sort(
      (a, b) => new Date(a.date) - new Date(b.date),
    );

    const buildRow = (record) => {
      const lunchHours = calculateTimeDifference(record.lunchOut, record.lunchIn);
      const workingHours = calculateNetWorkingHours(
        record.inTime,
        record.outTime,
        record.lunchOut,
        record.lunchIn,
      );
      const isHoliday = isHolidayOff(record);

      return {
        ID: record.id,
        Name: record.name,
        Date: formatDate(record.date),
        Day: record.day,
        "In Time": isHoliday ? "—" : record.inTime || "—",
        "System In Time": isHoliday ? "—" : record.systemInTime || "N/A",
        "Delay Reason": record.delayReason || "",
        "Lunch Out": isHoliday ? "—" : record.lunchOut || "—",
        "Lunch In": isHoliday ? "—" : record.lunchIn || "—",
        "Out Time": isHoliday ? "—" : record.outTime || "—",
        "System Out Time": isHoliday ? "—" : record.systemOutTime || "—",
        "Lunch Hours": isHoliday ? "—" : lunchHours,
        "Working Hours": isHoliday ? "—" : workingHours,
        "Gross Hours": isHoliday
          ? "—"
          : computeGrossHours(lunchHours, workingHours),
        "Daily Leave Type": record.dailyLeaveType || "N/A",
        "Site Comments": record.siteComments || "",
        Permission: record.permissionType || "N/A",
        Hours: record.hours || "N/A",
        "Leave Type": isHoliday
          ? `Holiday - ${record.holidayName}`
          : getLeaveOrHoliday(record),
        "In Time By": record.inTimeBy || "—",
        "Out Time By": record.outTimeBy || "—",
      };
    };

    // Month motham fill cheyyali ante: month+year select chesi, vere filters lekapovali
    const canFillMonth =
      selectedMonth &&
      selectedYear &&
      !selectedDate &&
      punchFilter === "all" &&
      !isGrossHoursFilterActive &&
      selectedCategory === "all";

    const todayKey = toKeyFromDate(new Date());
    function toKeyFromDate(d) {
      return [
        d.getFullYear(),
        String(d.getMonth() + 1).padStart(2, "0"),
        String(d.getDate()).padStart(2, "0"),
      ].join("-");
    }
    const hexToRgb = (hex) => hex.replace("#", "").toUpperCase();

    const wb = XLSX.utils.book_new();
    const uniqueIds = [...new Set(sortedRecords.map((r) => r.id))].sort();

    uniqueIds.forEach((empId) => {
      const empRecords = sortedRecords.filter(
        (r) => String(r.id) === String(empId),
      );

      // 1. Existing records -> status tag
      const entries = empRecords.map((r) => ({
        dateKey: toKey(r.date),
        row: buildRow(r),
        status: r.holidayName
          ? "holiday"
          : r.leaveType && !isNoCategory(r)
            ? "leave"
            : "normal",
      }));

      // 2. Record lekapothe aa dates ni red row ga add cheyyadam
      if (canFillMonth) {
        const year = Number(selectedYear);
        const month = Number(selectedMonth);
        const daysInMonth = new Date(year, month, 0).getDate();
        const existing = new Set(entries.map((e) => e.dateKey));
        const staff = staffRecords.find((s) => String(s.id).trim() === String(empId).trim());
        const joining = staff?.onboardingDate ? toKey(staff.onboardingDate) : "";
        const empName = empRecords[0]?.name || staff?.name || "";

        for (let d = 1; d <= daysInMonth; d++) {
          const dateKey = `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
          if (existing.has(dateKey)) continue;
          if (dateKey > todayKey) continue; // future dates skip
          if (dateKey === todayKey && !includeToday) continue; // today skip
          if (joining && dateKey < joining) continue; // joining mundu skip

          const dt = new Date(`${dateKey}T00:00:00`);
          entries.push({
            dateKey,
            status: "missing",
            row: {
              ID: empId,
              Name: empName,
              Date: formatDate(dateKey),
              Day: dt.toLocaleDateString("en-US", { weekday: "long" }),
              "In Time": "—",
              "System In Time": "—",
              "Delay Reason": "",
              "Lunch Out": "—",
              "Lunch In": "—",
              "Out Time": "—",
              "System Out Time": "—",
              "Lunch Hours": "—",
              "Working Hours": "—",
              "Gross Hours": "—",
              "Daily Leave Type": "N/A",
              "Site Comments": "",
              Permission: "N/A",
              Hours: "N/A",
              "Leave Type": "No Data",
              "In Time By": "—",
              "Out Time By": "—",
            },
          });
        }
        entries.sort((a, b) => a.dateKey.localeCompare(b.dateKey));
      }

      const ws = XLSX.utils.json_to_sheet(entries.map((e) => e.row));

      // 3. Styling
      const range = XLSX.utils.decode_range(ws["!ref"]);
      for (let R = range.s.r; R <= range.e.r; ++R) {
        const status = R === 0 ? "header" : entries[R - 1]?.status;

        for (let C = range.s.c; C <= range.e.c; ++C) {
          const addr = XLSX.utils.encode_cell({ r: R, c: C });
          if (!ws[addr]) continue;

          const style = {
            alignment: { horizontal: "center", vertical: "center", wrapText: true },
            border: {
              top: { style: "thin", color: { rgb: "000000" } },
              bottom: { style: "thin", color: { rgb: "000000" } },
              left: { style: "thin", color: { rgb: "000000" } },
              right: { style: "thin", color: { rgb: "000000" } },
            },
            font: R === 0 ? { bold: true } : {},
          };


          if (status === "leave") {
            style.font = { bold: true, color: { rgb: hexToRgb(leaveColor) } };
          } else if (status === "missing") {
            style.font = { bold: true, color: { rgb: hexToRgb(missingColor) } };
          }

          ws[addr].s = style;
        }
      }

      ws["!cols"] = Object.keys(entries[0]?.row || {}).map(() => ({ wch: 15 }));
      XLSX.utils.book_append_sheet(wb, ws, String(empId).slice(0, 31));
    });

    XLSX.writeFile(wb, `Attendance_Report_${selectedMonth}_${selectedYear}.xlsx`);
  };

  const exportPendingUpdatesToExcel = () => {
    // Use exactly the records currently displayed in the UI.
    // Do not apply any additional filters or generate new records here.
    const sortedRecords = [...filteredRecords].sort((a, b) => {
      const employeeA = String(a.id || "").trim();
      const employeeB = String(b.id || "").trim();

      const employeeCompare = employeeA.localeCompare(employeeB, undefined, {
        numeric: true,
        sensitivity: "base",
      });

      if (employeeCompare !== 0) {
        return employeeCompare;
      }

      return new Date(a.date) - new Date(b.date);
    });

    if (sortedRecords.length === 0) {
      alert("No records match the currently applied filters.");
      return;
    }

    const headers = [
      "Employee ID",
      "Employee Name",
      "Date",
      "Day",
      "Pending Update",
      "In Time",
      "System In Time",
      "Delay Reason",
      "Lunch Out",
      "Lunch In",
      "Out Time",
      "System Out Time",
      "Lunch Hours",
      "Working Hours",
      "Gross Hours",
      "Leave Type",
      "Daily Leave Type",
      "Site Comments",
      "Permission",
      "Hours",
      "Category",
      "Location",
      "In Time By",
      "Out Time By",
    ];

    const getPendingUpdate = (record) => {
      const pendingUpdates = [];

      // 1. Missing In / Out / Both / Full-day attendance
      if (punchFilter !== "all") {
        const isHoliday = !!record.holidayName;
        const isLeave = !!record.leaveType;

        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const recordDate = new Date(record.date);
        recordDate.setHours(0, 0, 0, 0);

        const isToday = recordDate.getTime() === today.getTime();

        if (!isHoliday && !isLeave) {
          const missingIn = isMissingTime(record.inTime);
          const missingOut = isMissingTime(record.outTime);

          if (punchFilter === "in" && missingIn) {
            pendingUpdates.push("In Time Missing");
          }

          if (
            punchFilter === "out" &&
            (includeToday || !isToday) &&
            missingOut
          ) {
            pendingUpdates.push("Out Time Missing");
          }

          if (
            punchFilter === "both" &&
            (includeToday || !isToday) &&
            (missingIn || missingOut)
          ) {
            if (missingIn && missingOut) {
              pendingUpdates.push("Both In Time & Out Time Missing");
            } else if (missingIn) {
              pendingUpdates.push("In Time Missing");
            } else if (missingOut) {
              pendingUpdates.push("Out Time Missing");
            }
          }
        }

        if (
          punchFilter === "missing-day" &&
          (includeToday || !isToday) &&
          (record.missingAttendance ||
            (!isHoliday &&
              !isLeave &&
              (isMissingTime(record.inTime) || isMissingTime(record.outTime))))
        ) {
          pendingUpdates.push("Employee Missed Attendance");
        }
      }

      // 2. Gross Hours
      if (isGrossHoursFilterActive && grossHoursLimit.trim() !== "") {
        const hasInTime = !isMissingTime(record.inTime);
        const hasOutTime = !isMissingTime(record.outTime);

        if (hasInTime && hasOutTime) {
          const lunchHours = calculateTimeDifference(
            record.lunchOut,
            record.lunchIn,
          );

          const workingHours = calculateNetWorkingHours(
            record.inTime,
            record.outTime,
            record.lunchOut,
            record.lunchIn,
          );

          const grossHours = computeGrossHours(lunchHours, workingHours);

          const [hours, minutes] = grossHours.split(":").map(Number);
          const grossTotalMinutes = hours * 60 + minutes;
          const grossLimitMinutes = Number(grossHoursLimit) * 60;

          const grossHoursPassed =
            Number.isFinite(grossLimitMinutes) &&
            grossLimitMinutes >= 0 &&
            grossTotalMinutes <= grossLimitMinutes;

          if (grossHoursPassed) {
            pendingUpdates.push(`Gross Hours (Max: ${grossHoursLimit})`);
          }
        }
      }

      // 3. Category
      if (selectedCategory !== "all") {
        const leaveTypeValue = String(record.leaveType ?? "").trim();
        const categoryPassed =
          selectedCategory === "N/A"
            ? !leaveTypeValue && !record.holidayName
            : leaveTypeValue === selectedCategory;

        if (categoryPassed) {
          pendingUpdates.push(`Category: ${selectedCategory}`);
        }
      }

      return pendingUpdates.length ? pendingUpdates.join(", ") : "—";
    };

    // Export the same fields and values displayed by the UI.
    const rows = sortedRecords.map((record) => {
     const isHoliday = isHolidayOff(record);

      const lunchHours = calculateTimeDifference(
        record.lunchOut,
        record.lunchIn,
      );

      const workingHours = calculateNetWorkingHours(
        record.inTime,
        record.outTime,
        record.lunchOut,
        record.lunchIn,
      );

      const grossHours = computeGrossHours(lunchHours, workingHours);

      return {
        "Employee ID": record.id || "",
        "Employee Name": record.name || "",
        Date: formatDate(record.date),
        Day:
          record.day ||
          new Date(record.date).toLocaleDateString("en-US", {
            weekday: "long",
          }),
        "Pending Update": getPendingUpdate(record),

        "In Time": isHoliday ? "—" : record.inTime || "—",
        "System In Time": isHoliday ? "—" : record.systemInTime || "—",
        "Delay Reason": record.delayReason || "—",
        "Lunch Out": isHoliday ? "—" : record.lunchOut || "—",
        "Lunch In": isHoliday ? "—" : record.lunchIn || "—",
        "Out Time": isHoliday ? "—" : record.outTime || "—",
        "System Out Time": isHoliday ? "—" : record.systemOutTime || "—",
        "Lunch Hours": isHoliday ? "—" : lunchHours,
        "Working Hours": isHoliday ? "—" : workingHours,
        "Gross Hours": isHoliday ? "—" : grossHours,
               "Leave Type": isHoliday
          ? `Holiday: ${record.holidayName}`
          : record.missingAttendance
            ? "Employee Missed Attendance"
            : punchFilter !== "all" && !record.leaveType && !record.holidayName
              ? getAttendanceMissingLabel(record)
              : getLeaveOrHoliday(record),

        "Daily Leave Type": record.dailyLeaveType || "—",
        "Site Comments": record.siteComments || "—",
        Permission: record.permissionType || "—",
        Hours: record.hours ?? "—",

        Category: record.leaveType || "N/A",

        Location: record.location || "N/A",
        "In Time By": record.inTimeBy || "—",
        "Out Time By": record.outTimeBy || "—",
      };
    });

    const worksheet = XLSX.utils.json_to_sheet(rows, {
      header: headers,
    });

    // Column widths
    worksheet["!cols"] = [
      { wch: 15 },
      { wch: 23 },
      { wch: 14 },
      { wch: 14 },
      { wch: 35 },
      { wch: 13 },
      { wch: 16 },
      { wch: 22 },
      { wch: 13 },
      { wch: 13 },
      { wch: 13 },
      { wch: 14 },
      { wch: 16 },
      { wch: 14 },
      { wch: 30 },
      { wch: 22 },
      { wch: 30 },
      { wch: 15 },
      { wch: 12 },
      { wch: 22 },
      { wch: 18 },
      { wch: 18 },
      { wch: 18 },
    ];
    // Apply styling
    const range = XLSX.utils.decode_range(worksheet["!ref"]);

    for (let row = range.s.r; row <= range.e.r; row++) {
      for (let col = range.s.c; col <= range.e.c; col++) {
        const address = XLSX.utils.encode_cell({
          r: row,
          c: col,
        });

        if (!worksheet[address]) continue;

        worksheet[address].s = {
          font: {
            name: "Aptos",
            sz: 10,
            bold: row === 0,
            color: {
              rgb: row === 0 ? "FFFFFF" : "243247",
            },
          },
          fill: {
            fgColor: {
              rgb: row === 0 ? "1F4E78" : row % 2 === 0 ? "F3F7FC" : "FFFFFF",
            },
          },
          alignment: {
            horizontal: "center",
            vertical: "center",
            wrapText: true,
          },
          border: {
            top: {
              style: "thin",
              color: { rgb: "D6DEE8" },
            },
            bottom: {
              style: "thin",
              color: { rgb: "D6DEE8" },
            },
            left: {
              style: "thin",
              color: { rgb: "D6DEE8" },
            },
            right: {
              style: "thin",
              color: { rgb: "D6DEE8" },
            },
          },
        };
      }
    }

    worksheet["!rows"] = [{ hpt: 30 }];

    if (worksheet["!ref"]) {
      worksheet["!autofilter"] = {
        ref: worksheet["!ref"],
      };
    }

    worksheet["!freeze"] = {
      xSplit: 0,
      ySplit: 1,
    };

    const workbook = XLSX.utils.book_new();

    XLSX.utils.book_append_sheet(workbook, worksheet, "Pending Updates");

    XLSX.writeFile(
      workbook,
      `Pending_Updates_${selectedMonth || "AllMonths"}_${selectedYear || "AllYears"
      }.xlsx`,
    );
  };

  const allYears = Array.from(
    new Set(records.map((r) => new Date(r.date).getFullYear())),
  )
    .filter(Boolean)
    .sort((a, b) => b - a);

  const categoryOptions = useMemo(() => {
    const categories = new Set();

    records.forEach((record) => {
      const category = String(record.leaveType || "").trim();

      if (!category) return;

      // Keep all C-off Leave variations out of dynamic options.
      if (category.toLowerCase().startsWith("c-off leave")) return;

      categories.add(category);
    });

    // Add exactly one standard C-off Leave option.
    categories.add("C-off Leave");

    return [...categories].sort((a, b) => a.localeCompare(b));
  }, [records]);


  const employeeOptions = useMemo(() => {
    const map = new Map();

    // Staff collection nundi (status tho patu)
    staffRecords.forEach((s) => {
      if (!s.id) return;
      const id = String(s.id).trim();
      const isInactive =
        String(s.status || "").trim().toLowerCase() === "inactive employee";

      map.set(id, {
        id,
        name: s.name || "",
        active: !isInactive,
      });
    });

    // Staff lo lekapoyina, attendance records lo unna vallu (active ga teesukundam)
    records.forEach((r) => {
      const id = String(r.id || "").trim();
      if (id && !map.has(id)) {
        map.set(id, { id, name: r.name || "", active: true });
      }
    });

    return [...map.values()].sort((a, b) =>
      a.id.localeCompare(b.id, undefined, { numeric: true }),
    );
  }, [staffRecords, records]);

  const groupedEmployeeOptions = useMemo(() => {
    const term = employeeSearch.toLowerCase().trim();

    const matches = employeeOptions.filter(
      (e) =>
        !term ||
        e.id.toLowerCase().includes(term) ||
        e.name.toLowerCase().includes(term),
    );

    return {
      selected: matches.filter((e) => selectedEmployees.includes(e.id)),
      active: matches.filter(
        (e) => e.active && !selectedEmployees.includes(e.id),
      ),
      inactive: matches.filter(
        (e) => !e.active && !selectedEmployees.includes(e.id),
      ),
      all: matches,
    };
  }, [employeeOptions, employeeSearch, selectedEmployees]);

  const toggleEmployee = (id) => {
    setSelectedEmployees((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  // Bayata click chesthe dropdown close
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (
        employeeDropdownRef.current &&
        !employeeDropdownRef.current.contains(e.target)
      ) {
        setEmployeeDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const imageChunks = useMemo(() => {
    if (!imageExporting) return [];

    // Date wise, tarvata ID wise sort (oke roju 5 members ante okka chota untaru)
    const sorted = [...filteredRecords].sort((a, b) => {
      const d = new Date(a.date) - new Date(b.date);
      if (d !== 0) return d;
      return String(a.id || "").localeCompare(String(b.id || ""), undefined, {
        numeric: true,
      });
    });

    // Employee wise kakunda, motham rows ni chunks ga vidadeestam
    const parts = Math.ceil(sorted.length / ROWS_PER_IMAGE);
    const chunks = [];

    for (let p = 0; p < parts; p++) {
      chunks.push({
        part: p + 1,
        totalParts: parts,
        rows: sorted.slice(p * ROWS_PER_IMAGE, (p + 1) * ROWS_PER_IMAGE),
      });
    }

    return chunks;
  }, [imageExporting, filteredRecords]);

  const startImageExport = () => {
    if (filteredRecords.length === 0) {
      alert("No records match the currently applied filters.");
      return;
    }
    setImageExporting(true);
  };

  useEffect(() => {
    if (!imageExporting || imageChunks.length === 0) return;

    const capture = async () => {
      try {
        // Fonts ready ayyaka matrame start (200ms blind wait kante better)
        if (document.fonts?.ready) await document.fonts.ready;
        await new Promise((r) => requestAnimationFrame(() => r()));

        const monthLabel = selectedMonth
          ? new Date(0, Number(selectedMonth) - 1).toLocaleString("default", {
            month: "long",
          })
          : "AllMonths";
        const yearLabel = selectedYear || "AllYears";

        // Anni images ni parallel ga generate chey (okati tarvata okati kakunda)
        const urls = await Promise.all(
          imageChunks.map((_, i) =>
            toPng(imageChunkRefs.current[i], {
              backgroundColor: "#ffffff",
              pixelRatio: 1.5,   // 2 → 1.5 (speed ekkuva, quality ippatiki bagane untundi)
              skipFonts: true,   // font embedding skip (chala time save)
            }),
          ),
        );

        // Download chey (gap chinnadi)
        for (let i = 0; i < urls.length; i++) {
          const chunk = imageChunks[i];
          const partSuffix =
            chunk.totalParts > 1 ? `_part${chunk.part}of${chunk.totalParts}` : "";

          const link = document.createElement("a");
          link.download = `Attendance_${monthLabel}_${yearLabel}${partSuffix}.png`;
          link.href = urls[i];
          link.click();

          if (i < urls.length - 1) await new Promise((r) => setTimeout(r, 150));
        }
      } catch (err) {
        console.error("Image export error:", err);
        alert("Could not create the images. Please try again.");
      } finally {
        setImageExporting(false);
      }
    };

    capture();
  }, [imageExporting, imageChunks, selectedMonth, selectedYear]);

  const handleResetFilters = () => {
    const now = new Date();

    setSelectedMonth(now.getMonth() + 1);
    setSelectedYear(now.getFullYear());
    setPunchFilter("all");
    setIncludeToday(false);
    setGrossHoursLimit("6");
    setIsGrossHoursFilterActive(false);
    setSelectedCategory("all");
    setSelectedDate("");
    setSearchTerm("");
    setSelectedEmployees([]);
    setEmployeeSearch("");
  };

  return (
    <div className="container admin-container mt-4">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <h2 className="admin-title">Attendance Sheet</h2>
        {/* --- ADD HOLIDAY BUTTON --- */}
        <button className="btn btn-danger" onClick={() => setShowModal(true)}>
          + Add Festival Holiday
        </button>
      </div>

      <form onSubmit={handleAddEntry} className="d-flex flex-wrap mb-3" style={{ gap: 8 }}>
        <select
          className="form-control" style={{ maxWidth: 260 }} required
          value={addForm.id}
          onChange={(e) => setAddForm({ ...addForm, id: e.target.value })}
        >
          <option value="">Select Employee</option>
          {employeeOptions.filter((x) => x.active).map((x) => (
            <option key={x.id} value={x.id}>{x.id} - {x.name}</option>
          ))}
        </select>
        <input
          type="date" className="form-control" style={{ maxWidth: 180 }} required
          max={new Date().toLocaleDateString("en-CA")}
          value={addForm.date}
          onChange={(e) => setAddForm({ ...addForm, date: e.target.value })}
        />
        <button className="btn btn-primary" disabled={historyStatus !== "done"}>
          + Add Entry
        </button>
      </form>


      {/* --- HOLIDAY MODAL --- */}
      {showModal && (
        <div className="modal-overlay">
          <div className="holiday-modal">
            <h4>Add Festival Holiday</h4>
            <div className="mb-3">
              <label>Holiday Date</label>
              <input
                type="date"
                className="form-control"
                value={holidayData.date}
                onChange={(e) =>
                  setHolidayData({ ...holidayData, date: e.target.value })
                }
              />
            </div>
            <div className="mb-3">
              <label>Holiday Name</label>
              <input
                type="text"
                className="form-control"
                placeholder="e.g. Diwali"
                value={holidayData.name}
                onChange={(e) =>
                  setHolidayData({ ...holidayData, name: e.target.value })
                }
              />
            </div>
            <div className="d-flex justify-content-end gap-2">
              <button
                className="btn btn-secondary"
                onClick={() => setShowModal(false)}
              >
                Cancel
              </button>
              <button className="btn btn-primary" onClick={handleAddHoliday}>
                Save Holiday
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --- Filter Toolbar --- */}
      <div className="attendance-toolbar">
        <div className="filter-group">
          {/* Month */}
          <div className="select-box">
            <label>Month</label>
            <select
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
            >
              <option value="">All Months</option>

              {Array.from({ length: 12 }, (_, i) => (
                <option key={i + 1} value={i + 1}>
                  {new Date(0, i).toLocaleString("default", {
                    month: "long",
                  })}
                </option>
              ))}
            </select>
          </div>

          {/* Year */}
          <div className="select-box">
            <label>Year</label>
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(e.target.value)}
            >
              <option value="">All Years</option>

              {allYears.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>

          {/* Missing Attendance */}
          <div className="select-box">
            <label>Missing Attendance</label>

            <select
              value={punchFilter}
              onChange={(e) => setPunchFilter(e.target.value)}
            >
              <option value="all">All Records</option>
              <option value="in">In Time Missing</option>
              <option value="out">Out Time Missing</option>
              <option value="both">Both In Time & Out Time Missing</option>
              <option value="missing-day">Employee Missed Attendance</option>
            </select>
          </div>

          {/* Include Today */}
          <div className="include-today-filter">
            <input
              id="includeToday"
              type="checkbox"
              checked={includeToday}
              onChange={(e) => setIncludeToday(e.target.checked)}
            />

            <label htmlFor="includeToday">Include Today</label>
          </div>

          {/* Gross Hours */}
          <div className="select-box">
            <label>Gross Hours (Max)</label>

            <div className="gross-hours-control">
              <input
                type="number"
                min="0"
                max="24"
                step="0.5"
                value={grossHoursLimit}
                readOnly={!isGrossHoursFilterActive}
                onClick={() => {
                  if (!isGrossHoursFilterActive) {
                    setIsGrossHoursFilterActive(true);
                  }
                }}
                onChange={(e) => setGrossHoursLimit(e.target.value)}
                placeholder="Enter hours"
              />

              <button
                type="button"
                className={`gross-toggle ${isGrossHoursFilterActive ? "active" : ""
                  }`}
                onClick={() =>
                  setIsGrossHoursFilterActive((previous) => !previous)
                }
              >
                {isGrossHoursFilterActive ? "On" : "Off"}
              </button>
            </div>
          </div>

          {/* Category */}
          <div className="select-box">
            <label>Category</label>

            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
            >
              <option value="all">All Categories</option>
              <option value="N/A">N/A (No Category)</option>

              {categoryOptions.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
          </div>

          {/* Specific Date */}
          <div className="select-box">
            <label>Specific Date</label>

            <div className="date-input-wrapper">
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
              />

              {selectedDate && (
                <button
                  type="button"
                  className="clear-btn"
                  onClick={() => setSelectedDate("")}
                >
                  ×
                </button>
              )}
            </div>
          </div>

          {/* Employees (multi-select) */}
          <div className="select-box employee-multiselect" ref={employeeDropdownRef}>
            <label>Employees</label>

            <button
              type="button"
              className="employee-select-btn"
              onClick={() => setEmployeeDropdownOpen((o) => !o)}
            >
              <span className="employee-select-text">
                {selectedEmployees.length === 0
                  ? "All Employees"
                  : selectedEmployees.length <= 2
                    ? selectedEmployees.join(", ")
                    : `${selectedEmployees.slice(0, 2).join(", ")} +${selectedEmployees.length - 2}`}
              </span>
              <span className="caret">▾</span>
            </button>

            {employeeDropdownOpen && (
              <div className="employee-dropdown">
                <input
                  type="text"
                  className="employee-dropdown-search"
                  placeholder="Search ID or Name..."
                  value={employeeSearch}
                  onChange={(e) => setEmployeeSearch(e.target.value)}
                  autoFocus
                />

                <div className="employee-dropdown-actions">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedEmployees((prev) => [
                        ...new Set([
                          ...prev,
                          ...groupedEmployeeOptions.all
                            .filter((e) => e.active)
                            .map((e) => e.id),
                        ]),
                      ])
                    }
                  >
                    Select Active
                  </button>
                  <button type="button" onClick={() => setSelectedEmployees([])}>
                    Clear
                  </button>
                </div>

                <div className="employee-dropdown-list">
                  {groupedEmployeeOptions.all.length === 0 && (
                    <div className="employee-empty">No employees found</div>
                  )}

                  {/* 1. Selected */}
                  {groupedEmployeeOptions.selected.length > 0 && (
                    <>
                      <div className="employee-group-title selected">
                        Selected ({groupedEmployeeOptions.selected.length})
                      </div>
                      {groupedEmployeeOptions.selected.map((emp) => (
                        <label key={emp.id} className="employee-option checked">
                          <input
                            type="checkbox"
                            checked
                            onChange={() => toggleEmployee(emp.id)}
                          />
                          <span>
                            <strong>{emp.id}</strong> {emp.name}
                            {!emp.active && <em className="inactive-tag">Inactive</em>}
                          </span>
                        </label>
                      ))}
                    </>
                  )}

                  {/* 2. Active */}
                  {groupedEmployeeOptions.active.length > 0 && (
                    <>
                      <div className="employee-group-title">
                        Active ({groupedEmployeeOptions.active.length})
                      </div>
                      {groupedEmployeeOptions.active.map((emp) => (
                        <label key={emp.id} className="employee-option">
                          <input
                            type="checkbox"
                            checked={false}
                            onChange={() => toggleEmployee(emp.id)}
                          />
                          <span>
                            <strong>{emp.id}</strong> {emp.name}
                          </span>
                        </label>
                      ))}
                    </>
                  )}

                  {/* 3. Inactive (bottom lo) */}
                  {groupedEmployeeOptions.inactive.length > 0 && (
                    <>
                      <div className="employee-group-title inactive">
                        Inactive / Exited ({groupedEmployeeOptions.inactive.length})
                      </div>
                      {groupedEmployeeOptions.inactive.map((emp) => (
                        <label key={emp.id} className="employee-option inactive">
                          <input
                            type="checkbox"
                            checked={false}
                            onChange={() => toggleEmployee(emp.id)}
                          />
                          <span>
                            <strong>{emp.id}</strong> {emp.name}
                          </span>
                        </label>
                      ))}
                    </>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Reset */}
          <button
            type="button"
            className="reset-filters-btn"
            onClick={handleResetFilters}
          >
            ↻ Reset Filters
          </button>
        </div>
      </div>

      {selectedEmployees.length > 0 && (
        <div className="selected-employee-chips">
          <span className="chips-label">Showing:</span>
          {selectedEmployees.map((id) => {
            const emp = employeeOptions.find((e) => e.id === id);
            return (
              <span key={id} className="employee-chip">
                {id}
                {emp?.name ? ` · ${emp.name}` : ""}
                <button
                  type="button"
                  aria-label={`Remove ${id}`}
                  onClick={() => toggleEmployee(id)}
                >
                  ×
                </button>
              </span>
            );
          })}
        </div>
      )}

      <div className="filter-result-count">
        <strong>{filteredRecords.length}</strong> records found
      </div>
      {historyStatus === "loading" && (
        <div className="history-note">⏳ Loading older records in background…</div>
      )}
      {historyStatus === "failed" && (
        <div className="history-note error">
          Older records could not be loaded. Please refresh the page.
        </div>
      )}
      <div className="working-days-summary">
        <div className="summary-card">
          <span>Calendar Days</span>
          <strong>{workingDaysSummary.totalDays}</strong>
        </div>

        <div className="summary-card">
          <span>Holidays & Weekly Offs</span>
          <strong>{workingDaysSummary.holidays}</strong>
        </div>

        <div className="summary-card">
          <span>Working Days</span>
          <strong>{workingDaysSummary.workingDays}</strong>
        </div>
      </div>

      {loading && <p className="status-msg">Loading records...</p>}
      {error && <p className="status-msg error">{error}</p>}

      {!loading && !error && (
        <>
          <div className="table-responsive scrollable-table-container">
            <table className="table table-bordered admin-table">
              <thead>
                <tr>
                  <th>Actions</th>
                  <th className="sticky-id">ID</th>                  <th>Name</th>
                  <th>Date</th>
                  <th>Day</th>
                  <th>In Time</th>
                  <th>System In</th>
                  <th>Delay Reason</th>
                  <th>Lunch Out</th>
                  <th>Lunch In</th>
                  <th>Out Time</th>
                  <th>System Out</th>
                  <th>Lunch Hrs</th>
                  <th>Work Hrs</th>
                  <th>Gross Hrs</th>
                  <th>Leave Type</th>
                  <th>Site Comments</th>
                  <th>Permission</th>
                  <th>Hrs</th>
                  <th>Category</th>
                  <th className="location-cell">Location</th>                                   <th>In Time By</th>
                  <th>Out Time By</th>
                </tr>
              </thead>
              <tbody>
                {filteredRecords.length > 0 ? (
                  filteredRecords.slice(0, visibleCount).map((record, idx) => {
                    const lunchH = calculateTimeDifference(
                      record.lunchOut,
                      record.lunchIn,
                    );
                    const workH = calculateNetWorkingHours(
                      record.inTime,
                      record.outTime,
                      record.lunchOut,
                      record.lunchIn,
                    );
                    const grossH = computeGrossHours(lunchH, workH);
                    const isHoliday = isHolidayOff(record);
                    const recordKey = getRecordKey(record);
                    const isEditing = false;
                    const isSaving = savingRecordKey === recordKey;

                    return (
                      <tr
                        key={recordKey || idx}
                        className={record.isLOP ? "lop-leave-row" : ""}
                      >
                        <td className="attendance-row-actions">
                          {isEditing ? (
                            <>
                              <button
                                type="button"
                                className="attendance-row-action save"
                                aria-label={`Save times for ${record.name} on ${formatDate(record.date)}`}
                                title="Save times"
                                disabled={isSaving}
                                onClick={() => handleSaveTimes(record)}
                              >
                                <FaSave />
                              </button>
                              <button
                                type="button"
                                className="attendance-row-action cancel"
                                aria-label="Cancel time editing"
                                title="Cancel"
                                disabled={isSaving}
                                onClick={() => {
                                  setEditingRecordKey(null);
                                  setEditingTimes({});
                                }}
                              >
                                <FaTimes />
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="attendance-row-action edit"
                              aria-label={`Edit times for ${record.name} on ${formatDate(record.date)}`}
                              title={
                                isHoliday
                                  ? "Holiday times cannot be edited"
                                  : "Edit times"
                              }
                              disabled={isHoliday || editingRecordKey !== null}
                              onClick={() => handleEditTimes(record)}
                            >
                              <FaEdit />
                            </button>
                          )}
                        </td>
                        <td className="sticky-id">{record.id}</td>                        <td>{record.name}</td>
                        <td>{formatDate(record.date)}</td>
                        <td>{record.day}</td>

                        {/* Attendance fields check for holiday */}
                        <td>
                          {isEditing ? (
                            <input
                              type="time"
                              aria-label={`In Time for ${record.name} on ${formatDate(record.date)}`}
                              value={editingTimes.inTime}
                              onChange={(e) =>
                                setEditingTimes((previous) => ({
                                  ...previous,
                                  inTime: e.target.value,
                                }))
                              }
                            />
                          ) : isHoliday ? (
                            "—"
                          ) : (
                            record.inTime || "—"
                          )}
                        </td>
                        <td>{isHoliday ? "—" : record.systemInTime || "—"}</td>
                        <td>{record.delayReason || "—"}</td>
                        <td>
                          {isEditing ? (
                            <input
                              type="time"
                              aria-label={`Lunch Out for ${record.name} on ${formatDate(record.date)}`}
                              value={editingTimes.lunchOut}
                              onChange={(e) =>
                                setEditingTimes((previous) => ({
                                  ...previous,
                                  lunchOut: e.target.value,
                                }))
                              }
                            />
                          ) : isHoliday ? (
                            "—"
                          ) : (
                            record.lunchOut || "—"
                          )}
                        </td>
                        <td>
                          {isEditing ? (
                            <input
                              type="time"
                              aria-label={`Lunch In for ${record.name} on ${formatDate(record.date)}`}
                              value={editingTimes.lunchIn}
                              onChange={(e) =>
                                setEditingTimes((previous) => ({
                                  ...previous,
                                  lunchIn: e.target.value,
                                }))
                              }
                            />
                          ) : isHoliday ? (
                            "—"
                          ) : (
                            record.lunchIn || "—"
                          )}
                        </td>
                        <td>
                          {isEditing ? (
                            <input
                              type="time"
                              aria-label={`Out Time for ${record.name} on ${formatDate(record.date)}`}
                              value={editingTimes.outTime}
                              onChange={(e) =>
                                setEditingTimes((previous) => ({
                                  ...previous,
                                  outTime: e.target.value,
                                }))
                              }
                            />
                          ) : isHoliday ? (
                            "—"
                          ) : (
                            record.outTime || "—"
                          )}
                        </td>
                        <td>{isHoliday ? "—" : record.systemOutTime || "—"}</td>
                        <td>{isHoliday ? "—" : lunchH}</td>
                        <td>{isHoliday ? "—" : workH}</td>
                        <td>{isHoliday ? "—" : grossH}</td>

                        <td>{record.dailyLeaveType || "—"}</td>
                        <td className="comment-cell">
                          {record.siteComments || "—"}
                        </td>
                        <td>{record.permissionType || "—"}</td>
                        <td>{record.hours || "—"}</td>

                       <td className={record.holidayName ? "holiday-text" : ""}>
  {record.holidayName
    ? `Holiday: ${record.holidayName}${isHoliday ? "" : " (Worked)"}`
    : record.missingAttendance
      ? "Employee Missed Attendance"
      : punchFilter !== "all" && !record.leaveType
        ? getAttendanceMissingLabel(record)
        : getLeaveOrHoliday(record)}
</td>

                        <td className="location-cell">{record.location || "N/A"}</td>                        <td>{record.inTimeBy || "—"}</td>
                        <td>{record.outTimeBy || "—"}</td>                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan="23" className="text-center">
                      No matching records found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div
            className="export-actions"
            style={{
              display: "flex",
              justifyContent: "center",
              gap: "14px",
              flexWrap: "wrap",
              margin: "22px 0",
            }}
          >
            <div style={{ display: "flex", gap: "16px", alignItems: "center", flexWrap: "wrap" }}>
              <label style={{ display: "flex", alignItems: "center", gap: "8px", fontWeight: 600 }}>
                Leave Colour
                <input
                  type="color"
                  value={leaveColor}
                  onChange={(e) => setLeaveColor(e.target.value)}
                  style={{ width: "40px", height: "32px", cursor: "pointer" }}
                />
              </label>

              <label style={{ display: "flex", alignItems: "center", gap: "8px", fontWeight: 600 }}>
                No Data Colour
                <input
                  type="color"
                  value={missingColor}
                  onChange={(e) => setMissingColor(e.target.value)}
                  style={{ width: "40px", height: "32px", cursor: "pointer" }}
                />
              </label>
            </div>

            <button
              className="btn-excel"
              onClick={exportToExcel}
              disabled={historyStatus === "loading"}
            >              📥 Download Excel Report
            </button>

            <button
              type="button"
              onClick={exportPendingUpdatesToExcel}
              disabled={historyStatus === "loading"} style={{
                background: "linear-gradient(135deg, #155eef, #0b3d91)",
                color: "#fff",
                border: "none",
                borderRadius: "8px",
                padding: "12px 22px",
                fontWeight: 600,
                boxShadow: "0 4px 10px rgba(21, 94, 239, 0.22)",
                cursor: "pointer",
              }}
            >
              📊 Download Pending Updates
            </button>

            <button
              type="button"
              onClick={startImageExport}
              disabled={historyStatus === "loading" || imageExporting}
              style={{
                background: "linear-gradient(135deg, #7c3aed, #5b21b6)",
                color: "#fff",
                border: "none",
                borderRadius: "8px",
                padding: "12px 22px",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {imageExporting ? "Creating images..." : "🖼️ Download as Image"}
            </button>
          </div>
        </>
      )}


      {imageExporting && (
        <div style={{ position: "fixed", left: "-100000px", top: 0 }}>
          {imageChunks.map((chunk, ci) => (
            <div
              key={chunk.part}
              ref={(el) => (imageChunkRefs.current[ci] = el)}
              style={{
                display: "inline-block",
                padding: "16px",
                background: "#fff",
                fontFamily: "Arial, sans-serif",
                marginBottom: 20,
              }}
            >
              <div
                style={{
                  fontSize: 16,
                  fontWeight: 700,
                  marginBottom: 10,
                  color: "#1e293b",
                }}
              >
                Attendance Report |{" "}
                {selectedMonth
                  ? new Date(0, Number(selectedMonth) - 1).toLocaleString("default", {
                    month: "long",
                  })
                  : "All Months"}{" "}
                {selectedYear || ""}
                {chunk.totalParts > 1
                  ? `  (Part ${chunk.part}/${chunk.totalParts})`
                  : ""}
              </div>

              <table style={{ borderCollapse: "collapse", fontSize: 13 }}>
                <thead>
                  <tr>
                    {["ID", "Name", "Date", "Day", "In Time", "Lunch Out", "Lunch In", "Out Time", "Location"].map((h) => (
                      <th
                        key={h}
                        style={{
                          background: "#1e293b",
                          color: "#fff",
                          padding: "8px 12px",
                          border: "1px solid #334155",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {chunk.rows.map((r, i) => {
                    const isHoliday = isHolidayOff(r);
                    const cell = (v) => (isHoliday ? "—" : v || "—");
                    const td = {
                      padding: "6px 12px",
                      border: "1px solid #cbd5e1",
                      textAlign: "center",
                      whiteSpace: "nowrap",
                      background: i % 2 ? "#f8fafc" : "#fff",
                    };

                    return (
                      <tr key={`${r.id}_${r.date}_${i}`}>
                        <td style={{ ...td, fontWeight: 600 }}>{r.id}</td>
                        <td style={td}>{r.name}</td>
                        <td style={td}>{formatDate(r.date)}</td>
                        <td style={td}>{r.day}</td>
                        <td style={td}>{cell(r.inTime)}</td>
                        <td style={td}>{cell(r.lunchOut)}</td>
                        <td style={td}>{cell(r.lunchIn)}</td>
                        <td style={td}>{cell(r.outTime)}</td>
                        <td style={{ ...td, textAlign: "left", whiteSpace: "normal", maxWidth: 380 }}>
                          {isHoliday ? `Holiday: ${r.holidayName}` : r.location || "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ))}
        </div>


      )}
     {editingRecordKey && editingRecord && (
  <EditTimeCards
    key={editingRecordKey}
    record={editingRecord}
    times={editingTimes}
    setTimes={setEditingTimes}
    saving={savingRecordKey === editingRecordKey}
    onSave={handleSaveTimes}
    onClose={() => {
      setEditingRecordKey(null);
      setEditingTimes({});
    }}
  />
)}

    </div>
  );
};

export default AttendanceSheet;
