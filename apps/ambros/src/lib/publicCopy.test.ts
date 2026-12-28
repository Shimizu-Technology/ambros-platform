import { afterEach, expect, it, vi } from "vitest";
import { fetchPublicJob, fetchPublicJobs } from "./careers";
import { fetchPublicHistoryMilestones } from "./historyMilestones";

const baseUrl = "https://api.example.test";
afterEach(() => vi.unstubAllGlobals());

it("omits only the known sample pay notes on cards and applications", async () => {
  const jobs = [
    {
      slug: "merchandiser-guam-hq",
      compensation_note: "Full-time with island health benefits and paid leave.",
    },
    {
      slug: "marketing-technician-guam-hq",
      compensation_note: "Full-time with on-the-job training and benefits.",
    },
    { slug: "warehouse-driver-guam-hq", compensation_note: "Full-time with benefits." },
    {
      slug: "synthetic-warehouse-associate-guam",
      compensation_note: "Competitive hourly pay with island benefits package",
    },
    { slug: "other", compensation_note: "Full-time with benefits." },
    { slug: "merchandiser-guam-hq", compensation_note: "Updated by staff" },
  ];
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, json: async () => ({ jobs, job: jobs[0] }) }),
  );
  const list = await fetchPublicJobs({ baseUrl });
  expect(list.status === "ok" && list.jobs.map((job) => job.compensation_note)).toEqual([
    null,
    null,
    null,
    null,
    "Full-time with benefits.",
    "Updated by staff",
  ]);
  expect(await fetchPublicJob("merchandiser-guam-hq", baseUrl)).toMatchObject({
    job: { compensation_note: null },
  });
});

it("uses one location for the export stop without renaming other stops or staff edits", async () => {
  const stop = { era_slug: "1982-one-million-cases", stop_location: "Guam & Chuuk (FSM)" };
  const history_milestones = [
    stop,
    { ...stop, era_slug: "another" },
    { ...stop, stop_location: "Updated" },
  ];
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, json: async () => ({ history_milestones }) }),
  );
  expect(
    (await fetchPublicHistoryMilestones(baseUrl)).milestones.map((row) => row.stop_location),
  ).toEqual(["Guam & Micronesia", "Guam & Chuuk (FSM)", "Updated"]);
});
