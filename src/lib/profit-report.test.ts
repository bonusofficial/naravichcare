import { describe, expect, it } from "vitest";
import { buildPackageFilterOptions, buildProfitMatch, splitPackageIds } from "./profit-report";

describe("profit report package filter", () => {
    it("groups a Package and a CoveragePlan with the same name into one option", () => {
        const options = buildPackageFilterOptions([
            { _id: "pkg1", name: "Accident Care" },
            { _id: "plan1", name: " Accident Care " },
            { _id: "plan2", name: "Total Protect" },
            { _id: "pkg2", name: "screen care" },
            { _id: "plan3", name: "Screen Care" },
            { _id: "x", name: "" },
        ]);
        expect(options).toEqual([
            { _id: "pkg1,plan1", name: "Accident Care" },
            { _id: "pkg2,plan3", name: "screen care" },
            { _id: "plan2", name: "Total Protect" },
        ]);
    });

    it("matches every id behind the chosen name, and a single id as before", () => {
        expect(buildProfitMatch({ packageId: "pkg1,plan1" }).packageType).toEqual({ $in: ["pkg1", "plan1"] });
        expect(buildProfitMatch({ packageId: "plan1" }).packageType).toBe("plan1");
        expect(buildProfitMatch({}).packageType).toBeUndefined();
        expect(splitPackageIds(" a, ,b ")).toEqual(["a", "b"]);
    });
});
