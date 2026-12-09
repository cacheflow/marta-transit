import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { MockInstance } from "vitest";
import GtfsRealtimeBindings from "gtfs-realtime-bindings";
import { Marta, BusService, TrainService } from "../app.ts";
import type { TrainArrival } from "../app.ts";

const { FeedMessage } = GtfsRealtimeBindings.transit_realtime;
let originalKey: string | undefined;
let fetchMock: MockInstance<typeof fetch>;

beforeEach(() => {
  originalKey = process.env.MARTA_API_KEY;
  process.env.MARTA_API_KEY = "test-key";
  fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
    throw new Error("Unexpected request");
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  if (originalKey === undefined) delete process.env.MARTA_API_KEY;
  else process.env.MARTA_API_KEY = originalKey;
});

const train: TrainArrival = {
  DESTINATION: "Airport",
  DIRECTION: "S",
  EVENT_TIME: "01/23/2025 11:50:06 AM",
  LINE: "RED",
  NEXT_ARR: "11:52:49 AM",
  STATION: "AIRPORT STATION",
  TRAIN_ID: "401",
  WAITING_SECONDS: "107",
  WAITING_TIME: "1 min",
  IS_REALTIME: "true",
  DELAY: "T582S",
};

function respondWithFeed(
  entity: GtfsRealtimeBindings.transit_realtime.IFeedEntity[],
) {
  const bytes = FeedMessage.encode({
    header: { gtfsRealtimeVersion: "2.0" },
    entity,
  }).finish();
  fetchMock.mockImplementation(
    async () => new Response(Uint8Array.from(bytes)),
  );
}

test("importing the entry point performs no requests or dotenv loading", () => {
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
        globalThis.fetch = () => { throw new Error('Import made a request'); };
        const before = JSON.stringify(process.env);
        await import(${JSON.stringify(new URL("../app.ts", import.meta.url).href)});
        if (before !== JSON.stringify(process.env)) throw new Error('Import changed environment');
    `,
    ],
    { encoding: "utf8" },
  );
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toBe("");
});

test("constructor captures the environment key, supports overrides, and never fetches", () => {
  const client = new Marta();
  process.env.MARTA_API_KEY = "changed";
  expect(client.apiKey).toBe("test-key");
  expect(client.trains.apiKey).toBe("test-key");
  expect(new Marta({ apiKey: "override" }).trains.apiKey).toBe("override");
  expect(client.buses).toBeInstanceOf(BusService);
  expect(client.trains).toBeInstanceOf(TrainService);
  expect(fetchMock).not.toHaveBeenCalled();
});

test("bus positions decode real protobuf bytes and preserve fields and feed order", async () => {
  delete process.env.MARTA_API_KEY;
  respondWithFeed([
    {
      id: "first",
      vehicle: {
        trip: { tripId: "T1", routeId: "3", directionId: 0 },
        position: { latitude: 33.75, longitude: -84.5, bearing: 90 },
        timestamp: 1788560400,
        vehicle: { id: "2417" },
      },
    },
    {
      id: "second",
      vehicle: {
        trip: { tripId: "T2" },
        position: { latitude: 33.5, longitude: -84.25 },
      },
    },
  ]);
  const feed = await new Marta().buses.getPositions();
  expect(feed).toBeInstanceOf(FeedMessage);
  expect(feed.entity.map((e) => e.id)).toEqual(["first", "second"]);
  expect(feed.entity[0].vehicle?.trip?.directionId).toBe(0);
  expect(feed.entity[0].vehicle?.position?.latitude).toBe(33.75);
  expect(Number(feed.entity[0].vehicle?.timestamp)).toBe(1788560400);
  const [url, options] = fetchMock.mock.calls[0];
  expect(String(url)).toMatch(/vehicle\/vehiclepositions.pb$/);
  expect(new Headers(options?.headers).has("Authorization")).toBe(false);
});

test("bus positions are returned based on routeId", async () => {
  delete process.env.MARTA_API_KEY;
  respondWithFeed([
    {
      id: "first",
      vehicle: {
        trip: { tripId: "T1", routeId: "3", directionId: 0 },
        position: { latitude: 33.75, longitude: -84.5, bearing: 90 },
        timestamp: 1788560400,
        vehicle: { id: "2417" },
      },
    },
    {
      id: "second",
      vehicle: {
        trip: { tripId: "T2" },
        position: { latitude: 33.5, longitude: -84.25 },
      },
    },
  ]);
  const feed = await new Marta().buses.getPositions({ routeId: "3" });
  expect(feed).toBeInstanceOf(FeedMessage);
  expect(feed.entity.map((e) => e.vehicle?.trip?.routeId)[0]).toBe("3");
});


test("bus positions are returned based on vehicleId", async () => {
  delete process.env.MARTA_API_KEY;
  respondWithFeed([
    {
      id: "first",
      vehicle: {
        trip: { tripId: "T1", routeId: "3", directionId: 0 },
        position: { latitude: 33.75, longitude: -84.5, bearing: 90 },
        timestamp: 1788560400,
        vehicle: { id: "2417" },
      },
    },
    {
      id: "second",
      vehicle: {
        trip: { tripId: "T2" },
        position: { latitude: 33.5, longitude: -84.25 },
      },
    },
  ]);
  const feed = await new Marta().buses.getPositions({ vehicleId: "2417" });
  expect(feed).toBeInstanceOf(FeedMessage);
  expect(feed.entity.map((e) => e.vehicle?.vehicle?.id)[0]).toBe("2417");
});


test("trip snapshots preserve canceled trips and original stop events", async () => {
  respondWithFeed([
    {
      id: "cancel",
      tripUpdate: { trip: { tripId: "T1", scheduleRelationship: 3 } },
    },
    {
      id: "active",
      tripUpdate: {
        trip: { tripId: "T2" },
        stopTimeUpdate: [
          {
            stopId: "S",
            stopSequence: 1,
            arrival: { time: 1788560400 },
            departure: { time: 1788560410 },
          },
        ],
      },
    },
  ]);
  const feed = await new BusService().getTrips();
  expect(feed.entity).toHaveLength(2);
  expect(feed.entity[0].tripUpdate?.trip.scheduleRelationship).toBe(3);
  expect(
    Number(feed.entity[1].tripUpdate?.stopTimeUpdate?.[0].departure?.time),
  ).toBe(1788560410);
  expect(String(fetchMock.mock.calls[0][0])).toMatch(
    /tripupdate\/tripupdates.pb$/,
  );
});

test("getPositions returns an empty feed without inventing entities", async () => {
  respondWithFeed([]);
  expect((await new BusService().getPositions()).entity).toEqual([]);
});

test("getTrips returns an empty feed without inventing entities", async () => {
  respondWithFeed([]);
  expect((await new BusService().getTrips()).entity).toEqual([]);
});

test("getTrips rejects malformed protobuf", async () => {
  fetchMock.mockImplementation(
    async () => new Response(new Uint8Array([0x0a, 0x05, 0x01])),
  );
  await expect(new BusService().getTrips()).rejects.toThrow();
});

test("getPositions rejects malformed protobuf", async () => {
  fetchMock.mockImplementation(
    async () => new Response(new Uint8Array([0x0a, 0x05, 0x01])),
  );
  await expect(new BusService().getPositions()).rejects.toThrow();
});

test("train arrivals retain original strings and extra fields and use documented authentication", async () => {
  fetchMock.mockImplementation(async () => Response.json([train]));
  const key = "key&with?characters";
  expect(await new Marta({ apiKey: key }).trains.getArrivals()).toEqual([
    train,
  ]);
  const [input, options] = fetchMock.mock.calls[0];
  const url = new URL(String(input));
  expect(url.protocol).toBe("https:");
  expect(url.searchParams.get("apiKey")).toBe(key);
  expect(url.searchParams.size).toBe(1);
  expect(new Headers(options?.headers).get("Accept")).toBe("application/json");
});

test("train queries require a key, while bus-only clients do not", async () => {
  delete process.env.MARTA_API_KEY;
  await expect(new Marta().trains.getArrivals()).rejects.toThrow(
    /API key is required/,
  );
  await expect(
    new TrainService({ apiKey: "  " }).getArrivals(),
  ).rejects.toThrow(/API key is required/);
  expect(fetchMock).not.toHaveBeenCalled();
});

test("empty rail response is valid", async () => {
  fetchMock.mockImplementation(async () => Response.json([]));
  expect(await new TrainService().getArrivals()).toEqual([]);
});

for (const payload of [
  { error: "bad key" },
  [null],
  [{ ...train, TRAIN_ID: 401 }],
  [{}],
]) {
  test(`rejects invalid rail response: ${JSON.stringify(payload)}`, async () => {
    fetchMock.mockImplementation(async () => Response.json(payload));
    await expect(new TrainService().getArrivals()).rejects.toThrow(TypeError);
  });
}

test("malformed rail JSON is rejected", async () => {
  fetchMock.mockImplementation(async () => new Response("{invalid"));
  await expect(new TrainService().getArrivals()).rejects.toThrow(SyntaxError);
});

for (const [name, query, duration] of [
  ["trains", (m: Marta) => m.trains.getArrivals(), 5000],
  ["positions", (m: Marta) => m.buses.getPositions(), 20000],
  ["trips", (m: Marta) => m.buses.getTrips(), 20000],
] as const) {
  test(`${name} creates a new timeout per request`, async () => {
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation(() => new AbortController().signal);
    if (name === "trains") {
      fetchMock.mockImplementation(async () => Response.json([]));
    } else {
      respondWithFeed([]);
    }
    const client = new Marta();
    expect(timeout).not.toHaveBeenCalled();
    await query(client);
    await query(client);
    expect(timeout.mock.calls).toEqual([[duration], [duration]]);
    expect(fetchMock.mock.calls[0][1]?.signal).not.toBe(
      fetchMock.mock.calls[1][1]?.signal,
    );
  });

  test(`${name} rejects non-success responses without echoing response bodies`, async () => {
    fetchMock.mockImplementation(
      async () => new Response("test-key", { status: 503 }),
    );
    const error = await query(new Marta()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/503/);
    expect((error as Error).message).not.toContain("test-key");
  });

  for (const error of [
    new TypeError("Network failure"),
    new DOMException("Timed out", "TimeoutError"),
  ]) {
    test(`${name} propagates ${error.name}`, async () => {
      fetchMock.mockImplementation(async () => {
        throw error;
      });
      await expect(query(new Marta())).rejects.toBe(error);
    });
  }
}
