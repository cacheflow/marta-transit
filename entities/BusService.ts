
import GtfsRealtimeBindings from "gtfs-realtime-bindings";
import type {OccupancyStatus} from "../types/index.js";
/** A decoded GTFS Realtime snapshot, with protobuf fields preserved. */
export type BusFeed = GtfsRealtimeBindings.transit_realtime.FeedMessage;

const BUS_VEHICLE_POSITIONS_URL =
  "https://gtfs-rt.itsmarta.com/TMGTFSRealTimeWebService/vehicle/vehiclepositions.pb";

  const BUS_TRIP_UPDATES_URL =
  "https://gtfs-rt.itsmarta.com/TMGTFSRealTimeWebService/tripupdate/tripupdates.pb";

export default class BusService {
  /** Returns the complete trip-update snapshot, including cancellations. */
  async getTrips(): Promise<BusFeed> {
    return this.getGtfsData(BUS_TRIP_UPDATES_URL);
  }

  /** Returns the complete vehicle-position snapshot. No API key is needed. */
  async getPositions({
    routeId,
    occupancyStatus,
  }: { routeId?: string; occupancyStatus?: OccupancyStatus } = {}): Promise<BusFeed> {
    const gtfsData = await this.getGtfsData(BUS_VEHICLE_POSITIONS_URL);
    let predicates = [];

    if (routeId) {
      predicates.push((el: any) => el.vehicle?.trip?.routeId === routeId);
    }
    
    if (occupancyStatus) {
      predicates.push((el: any) => el.vehicle?.occupancyStatus === occupancyStatus);
    }

    if (predicates.length > 0) {
      gtfsData.entity = gtfsData.entity.filter((el: any) => predicates.every((filter) => filter(el)));
    }

    return gtfsData;
  }

  private async getGtfsData(url: string): Promise<BusFeed> {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(20_000),
      headers: {
        Accept:
          "application/protobuf, application/protocol-buffer, application/octet-stream",
      },
    });
    
    if (!response.ok) {
      throw new Error(`MARTA bus request failed (HTTP ${response.status})`);
    }

    const bytes = new Uint8Array(await response.arrayBuffer());
    const feed = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(bytes);
    const error = GtfsRealtimeBindings.transit_realtime.FeedMessage.verify(feed);

    if (error) {
      throw new TypeError(`Invalid MARTA bus feed: ${error}`);
    }

    return feed;
  }
}
