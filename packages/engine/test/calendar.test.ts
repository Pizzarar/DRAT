import { describe, expect, it } from "vitest";
import { addMonths, compareMonths, daysInMonth, isLeapYear, monthsBetween, parseDate } from "../src/calendar.js";

describe("calendar", () => {
  it("addMonths across year boundaries, both directions", () => {
    expect(addMonths("2027-01", 1)).toBe("2027-02");
    expect(addMonths("2027-12", 1)).toBe("2028-01");
    expect(addMonths("2027-01", -1)).toBe("2026-12");
    expect(addMonths("2027-01", 600)).toBe("2077-01");
    expect(addMonths("2027-03", 0)).toBe("2027-03");
  });
  it("compare / between", () => {
    expect(compareMonths("2027-01", "2027-02")).toBeLessThan(0);
    expect(compareMonths("2028-01", "2027-12")).toBeGreaterThan(0);
    expect(compareMonths("2027-05", "2027-05")).toBe(0);
    expect(monthsBetween("2027-11", "2028-02")).toBe(3);
  });
  it("days in month incl. leap years", () => {
    expect(daysInMonth("2027-01")).toBe(31);
    expect(daysInMonth("2027-02")).toBe(28);
    expect(daysInMonth("2028-02")).toBe(29);
    expect(daysInMonth("2100-02")).toBe(28);
    expect(daysInMonth("2000-02")).toBe(29);
    expect(daysInMonth("2027-04")).toBe(30);
    expect(isLeapYear(2028)).toBe(true);
    expect(isLeapYear(1900)).toBe(false);
  });
  it("rejects malformed input", () => {
    expect(() => addMonths("2027-13", 1)).toThrow(RangeError);
    expect(() => addMonths("2027-1", 1)).toThrow(RangeError);
    expect(() => parseDate("2027-02-29")).toThrow(RangeError);
    expect(parseDate("2028-02-29")).toEqual({ month: "2028-02", day: 29 });
  });
});
