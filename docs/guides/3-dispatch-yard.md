# Dispatcher & yard quick guide — Fleet App

## Status board
**Status Board** shows every unit, refreshing every 30 seconds:
blue = **Out** (driver + time out), green = **In yard**, yellow = **In shop**, red = **Out of service**.
"Check!" means it has been out longer than the limit (96 hours by default). Was it checked in?

## Check a driver in/out (drivers don't use the app)
1. **Check In / Out** → tap the truck number.
2. Pick the **driver**. The app blocks drivers whose CDL or medical card has expired.
3. Pick the **trailer** (out only), and check the **odometer**: it's pre-filled from Samsara, so fix it only if the driver reports something different.
4. Tap the **fuel level**, then go through the checklist with the driver: **OK** or **Problem**.
5. Add any other problems (with photos if you can), then **Check OUT** / **Check IN**.
- If the driver reports something **unsafe**, choose **Unsafe**. The truck goes out of service and the shop is alerted.
- A driver calls in a breakdown → **Defects → Report a problem**.

## Samsara alerts
**Alerts** → *Needs review*. Open each one:
- **Reviewed** — nothing to do
- **Coached driver** — write what you talked about
- **Create work order / Send to shop** — vehicle problem
- **Dismiss** — false alarm (a reason is required)

Select several and tap **Mark reviewed** to clear them in bulk.

## Daily yard check (due by 10:00)
**Yard Check → Start yard check**. The list shows every unit that should be on site.
- Tap **Here** or **Not found** for each one.
- Tap the unit name for details: spot, condition, tires, loaded or empty, seal #, doors, reefer temp and fuel, photos.
- Damage? Add a **defect** right there.
- Found a unit that isn't on the list? Add it at the bottom.
- **Submit**. Missing units alert dispatch and the manager.
