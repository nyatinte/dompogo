# Physics report parity

This extension follows the original Pogostuck report (`/workspace/pogostuck-research/text.txt`). When the report's formula and prose/figures disagree, the formula wins. `src/pogo/constants.ts` is byte-identical to the reference demo's constants file, and both demos use the same physics constants and behavior.

## Report section map

| Section | Report subject | Implementation |
| --- | --- | --- |
| R1 射出角 | Launch angle = body axis 81.25% + surface normal 18.75% | `launch.ts` `computeLaunchDirection` blends stick axis and contact normal with `LAUNCH_STICK_WEIGHT : LAUNCH_NORMAL_WEIGHT` |
| R2 ブースト発動角 | Effective boost threshold 285° (645° in 720° mode) | `boost.ts` accumulates contact and airborne rotation and arms at 285°; `contact.ts` cancels on release/body hit and resets accumulation on tip landing while keeping armed state; `cycle.ts` consumes only the armed state on launch |
| R3 非線形ブースト数式 | `BP = pow(vec_length(speed), 0.925) × 1.65`, 300 BP cap and BP-to-apex table | `launch.ts` computes BP from 2D impact speed and interpolates `BP_APEX_TABLE_M` |
| R4 4G重力 | Body height ~1.5 m, 57 m fall in ~1.7 s, gravity ~39.45 m/s² | `REPORT_GRAVITY_M_PER_SEC2 = 2 × 57 / 1.7²`; 44 px body height maps to 1.5 m via `REPORT_PX_PER_M` |
| R5 接地圧縮フェーズ | Non-instant spring compression, A/D adjustment during contact, Space hold extends contact | `contact.ts` / `charge.ts` implement 300 ms base contact, +180 ms hold extension, fall-speed scaling, 600 ms cap, charge, compression and pivot |
| R6 回転慣性 | Rotation accelerates over ~0.18 s and coasts after release | `rotation.ts` implements ramp to 328°/s and 0.12 s release coast; `cycle.ts` applies the model |
| R7 ボンク | Tip vs body hit zones, shallow-angle bonk, zero momentum + weak recoil, steep-slope penalty, stick lock | `landing.ts` / `rotation.ts` implement tip 50° limit, 40° charged steep-slope limit, zero linear keep + recoil, tumble, and wall stick lock; `contact.ts` / `cycle.ts` allow standing up and re-hopping after a flat bonk |

## Adopted report model

- R1: Launch direction is shared by floors, slopes, walls and ceilings: `v_out = normalize(0.8125 d + 0.1875 n)`. On a 45° slope a vertical body axis is pushed ~8.0° toward the normal.
- R2: Net 285° rotation arms boost, including pre-rotation during the contact/charging phase. Holding jump through tip contact keeps it armed; landing resets accumulated rotation to 0 while retaining the armed state, and launching consumes only the armed state so accumulation does not carry across hops. Releasing jump, touching with the body, or bonking cancels it.
- R3: Boost power is derived from 2D impact speed `vec_length(speed)` with `BP = pow(vec_length(speed), 0.925) × 1.65`, capped at 300 BP. The table 90 BP / 5 m, 120 BP / 7 m, 135 BP / 10 m, 150 BP / 11 m, 235 BP / 35 m, 300 BP / 57 m (75 m fall) is linearly interpolated.
- R4: Body height ~1.5 m and 57 m fall in ~1.7 s give `REPORT_GRAVITY_M_PER_SEC2 = 2 × 57 / 1.7² ≈ 39.446 m/s²`. `PLAYER_HEIGHT = 44 px` maps to 1.5 m with `REPORT_PX_PER_M = 44 / 1.5 ≈ 29.333`. Rapier world scale is 100 px/m, so `GRAVITY_M_PER_SEC2 ≈ 11.571` and `GRAVITY_PX_PER_SEC2 ≈ 1157.093`.
- R5: Contact is a short compression phase, not an instant bounce. Base 300 ms, Space hold +180 ms, fall-speed extension 12 ms per 100 px/s, cap 600 ms. A/D rotation remains active during contact for launch-angle adjustment.
- R6: Rotation ramps to near max in ~0.18 s and coasts slightly after input release. Max angular speed is 328°/s (derivation below).
- R7: Hit detection separates the tip (valid) from head/body (failed). Body hit and too-shallow tip angle cause a bonk: retained velocity, fall rebound and boost are zeroed, leaving only weak recoil along the contact normal. Charged landings on steep slopes tighten the tip angle limit, and stick lock stops rotation into an adjacent wall using `Math.abs(normal.x) > Math.abs(normal.y)` so wall detection does not depend on normal sign. After a torso-floor contact, a clean tip landing clears the carried angular velocity so the character can rise and re-hop on flat ground instead of bonking again. Cosmetics never change hitboxes.

## Discrepancy log

| Topic | Original report text | Adopted value | Reason |
| --- | --- | --- | --- |
| 45° slope normal push | Figure says about 8.4°; same section gives formula `0.8125 d + 0.1875 n` | Formula gives `atan(0.1875 × sin45° / (0.8125 + 0.1875 × cos45°)) ≈ 7.99°`; tests check 8.0° ± 0.05° | Formula wins over the figure |
| Gravity | About 4× Earth (`4 × 9.80665 ≈ 39.23 m/s²`) and about 39.45 m/s² are both stated | `2 × 57 / 1.7² = 39.446366... m/s²` | Follow the formula derived from the 57 m / 1.7 s measurement |
| Consecutive boost BP | Apex table/graph says 135 BP (10 m); prose says normal consecutive boost 7 hits ~130 BP | Use table 135 BP (10 m); `CONSECUTIVE_BOOST_BP_BONUS = 135 − 90 = 45` | Table and graph win over prose |
| Rotation ramp | Prose says ~0.18 s from rest to near max; the pack's single community measurement cites 60 fps 2–3°/frame (~120–180°/s) and 36+ frames (low confidence) | Use report's `ROTATION_RAMP_SEC = 0.18`; keep the pack measurement only as low-confidence provenance | Original report wins over low-confidence pack measurement |

## Derivation of 328°/s max rotation

1. R6 gives `ROTATION_RAMP_SEC = 0.18 s`.
2. The old 244°/s derivation assumed rotation accumulation only in the air while computing the budget from the flat held-hop cycle. Because contact-phase rotation must be held to adjust the launch angle, holding the rotation key through contact exceeded the 50° tip limit and bonked, and the report's pre-rotation technique (start rotating just before takeoff so 285° is reached on a low hop) could not work. That derivation is replaced.
3. R2/R6 pre-rotation counts rotation during the charging/contact phase toward the boost accumulator. Accumulation is preserved across launch, reset at landing while keeping the armed state, and cancelled by releasing jump, non-tip contact, or a bonk.
4. The 120 Hz deterministic simulation is scanned on flat ground with jump always held, pressing a rotation key `T` ms before takeoff and holding it after takeoff until before landing. `T` must not bonk during contact, landing must be a clean tip landing within the 50° limit, and holding jump after landing must produce a boosted launch of at least 120 BP. The rotation budget is the time from pressing the rotation key to clean landing; reaching 285° (`boostReady`) must take at most 85% of that budget (≥15% margin). The smallest max angular speed from 120–360°/s in 4°/s steps is selected.
5. Measured with `T = 200 ms`: takeoff 2058.33 ms, rotation start 1858.33 ms, landing 3008.33 ms (both directions within ±30.8°), and `boostReady` at 2816.67 ms. That is 958.33 ms of a 1150 ms budget (16.67% margin). The boosted launch occurs at 3575.00 ms and its apex exceeds the normal 90 BP ceiling (151.39 px vs 146.67 px). 324°/s has no input sequence satisfying the conditions; 328°/s is the smallest 4°/s increment that does (verified for both directions by the R2 keyboard boost test). The limiter is 120 Hz quantization plus the fixed 200 ms lead and landing angle, not noise: the simulation is deterministic with fixed input and no random seed.
6. Therefore `ROTATION_MAX_DEG_PER_SEC = 328` and `ROTATION_ACCEL_DEG_PER_SEC2 = 328 / 0.18 ≈ 1822.22°/s²`. The post-release coast is an implementation choice `ROTATION_RELEASE_COAST_SEC = 0.12`, giving `ROTATION_RELEASE_DECEL_DEG_PER_SEC2 = 328 / 0.12 ≈ 2733.33°/s²`.

## Constants

Provenance categories: `report formula` (calculated from an original report formula), `report value` (stated directly in the report), `pack measurement (low confidence)` (single community measurement such as the pack), `implementation choice` (no numeric value in the report, chosen by this PoC). This table covers all 75 constants in `src/pogo/constants.ts`.

| Constant | Value | Report section | Provenance | Notes |
| --- | --- | --- | --- | --- |
| `FIXED_STEP_HZ` | `120` | — (implementation base) | implementation choice | Fixed physics step frequency; report does not disclose internal tick rate |
| `FIXED_STEP_MS` | `1000 / 120 ≈ 8.333` | — (implementation base) | implementation choice | `1000 / FIXED_STEP_HZ` |
| `FIXED_STEP_SEC` | `1 / 120 ≈ 0.008333` | — (implementation base) | implementation choice | `1 / FIXED_STEP_HZ` |
| `MAX_FRAME_DT_MS` | `50` | — (implementation base) | implementation choice | Maximum elapsed time ingested per render frame |
| `MAX_PHYSICS_STEPS_PER_FRAME` | `8` | — (implementation base) | implementation choice | Maximum physics steps per render frame |
| `PIXELS_PER_METER` | `100` | — (implementation base) | implementation choice | Stage px to Rapier metre ratio; distinct from report-metre `REPORT_PX_PER_M` |
| `PLAYER_WIDTH` | `18` | R7 ボンク | implementation choice | Torso collider width in px; report specifies only tip vs head/body two-zone split |
| `PLAYER_HEIGHT` | `44` | R4 4G重力 | implementation choice | Torso height in px; assigns report ~1.5 m body height to 44 px |
| `BODY_TO_TIP_PX` | `46` | R7 ボンク | implementation choice | Torso-center to tip-center distance at rest in px |
| `TIP_RADIUS` | `5` | R7 ボンク | implementation choice | Tip collider radius in px |
| `TORSO_MASS_KG` | `1` | — (implementation base) | implementation choice | Torso mass in kg |
| `STICK_MASS_KG` | `0.15` | — (implementation base) | implementation choice | Stick mass in kg |
| `BODY_FRICTION` | `0.45` | R5 接地圧縮フェーズ | implementation choice | Torso friction; report does not disclose non-Ice friction coefficients |
| `TIP_FRICTION` | `0.05` | R5 接地圧縮フェーズ | implementation choice | Tip friction |
| `REPORT_BODY_HEIGHT_M` | `1.5` | R4 4G重力 | report value | Character height is about 1.5 m |
| `REPORT_PX_PER_M` | `44 / 1.5 ≈ 29.333` | R4 4G重力 | implementation choice | Report-metre conversion mapping `PLAYER_HEIGHT` 44 px to report 1.5 m |
| `REPORT_GRAVITY_M_PER_SEC2` | `2 × 57 / 1.7² ≈ 39.446` | R4 4G重力 | report formula | Report-scale gravity from 57 m fall in about 1.7 s |
| `GRAVITY_PX_PER_SEC2` | `≈ 1157.093` | R4 4G重力 | report formula | `REPORT_GRAVITY_M_PER_SEC2 * REPORT_PX_PER_M` in stage px/s² |
| `GRAVITY_M_PER_SEC2` | `≈ 11.571` | R4 4G重力 | report formula | Rapier m/s² (`GRAVITY_PX_PER_SEC2 / PIXELS_PER_METER`), equivalent to report-scale 39.446 m/s² |
| `LAUNCH_STICK_WEIGHT` | `0.8125` | R1 射出角 | report formula | Body-axis weight in `v_out = 0.8125 d + 0.1875 n` |
| `LAUNCH_NORMAL_WEIGHT` | `0.1875` | R1 射出角 | report formula | Contact-normal weight in `v_out = 0.8125 d + 0.1875 n` |
| `BOOST_ROTATION_DEGREES` | `285` | R2 ブースト発動角 | report value | Effective boost rotation threshold 285°; 645°/720° mode is out of scope |
| `BOOST_POWER_EXPONENT` | `0.925` | R3 非線形ブースト数式 | report formula | `pow(vec_length(speed), 0.925) * 1.65` |
| `BOOST_POWER_COEFFICIENT` | `1.65` | R3 非線形ブースト数式 | report formula | `pow(vec_length(speed), 0.925) * 1.65` |
| `BOOST_POWER_MAX` | `300` | R3 非線形ブースト数式 | report value | 300 BP cap (57 m apex, reached by 75 m fall) |
| `BOOST_POWER_NORMAL_FLOOR` | `90` | R3 非線形ブースト数式 | report value | Normal jump 90 BP (~5 m) |
| `BOOST_BP_BONUS` | `30` | R3 非線形ブースト数式 | report value | Single boost 120 BP − normal 90 BP = 30 |
| `CONSECUTIVE_BOOST_BP_BONUS` | `45` | R3 非線形ブースト数式 | report value | Consecutive boost 135 BP − normal 90 BP = 45 |
| `BP_SPEED_UNITS_PER_M_PER_SEC` | `≈ 3.604143` | R3 非線形ブースト数式 | report formula | Report m/s to internal speed-unit factor reverse-calculated so 75 m fall speed gives 300 BP under `pow(speed, 0.925) * 1.65` |
| `UNCHARGED_APEX_BODY_HEIGHTS` | `2` | R3 非線形ブースト数式 | implementation choice | Uncharged apex body-height ratio; report only says early release loses most of rebound height |
| `UNCHARGED_APEX_PX` | `88` | R3 非線形ブースト数式 | implementation choice | `PLAYER_HEIGHT * UNCHARGED_APEX_BODY_HEIGHTS` |
| `BP_APEX_TABLE_M` | `[[90,5],[120,7],[135,10],[150,11],[235,35],[300,57]]` | R3 非線形ブースト数式 | report value | Report BP/apex table and graph; linearly interpolated between points |
| `GROUND_CONTACT_BASE_MS` | `300` | R5 接地圧縮フェーズ | pack measurement (low confidence) | Tuned so held contact 480 ms matches the pack's single 29-frame ~483 ms measurement; Space hold extending contact is report R5 |
| `GROUND_CONTACT_HOLD_EXTENSION_MS` | `180` | R5 接地圧縮フェーズ | pack measurement (low confidence) | Base 300 + hold 180 = 480 ms; report R5 says Space hold extends contact slightly |
| `GROUND_CONTACT_MAX_MS` | `600` | R5 接地圧縮フェーズ | implementation choice | Contact duration cap; report gives no exact ms |
| `GROUND_CONTACT_FALL_MS_PER_100_PX_PER_SEC` | `12` | R5 接地圧縮フェーズ | implementation choice | Quantifies report's deeper fall → longer contact relationship |
| `ROTATION_MAX_DEG_PER_SEC` | `328` | R6 回転慣性 | implementation choice | From the keyboard-sequence derivation above (replaces 244°/s); report gives no numeric max angular speed |
| `ROTATION_RAMP_SEC` | `0.18` | R6 回転慣性 | report value | About 0.18 s from rest to near max speed |
| `ROTATION_RELEASE_COAST_SEC` | `0.12` | R6 回転慣性 | implementation choice | Report says release has inertia but gives no deceleration time |
| `ROTATION_ACCEL_DEG_PER_SEC2` | `328 / 0.18 ≈ 1822.222` | R6 回転慣性 | implementation choice | `ROTATION_MAX_DEG_PER_SEC / ROTATION_RAMP_SEC` |
| `ROTATION_RELEASE_DECEL_DEG_PER_SEC2` | `328 / 0.12 ≈ 2733.333` | R6 回転慣性 | implementation choice | `ROTATION_MAX_DEG_PER_SEC / ROTATION_RELEASE_COAST_SEC` |
| `TIP_ALIGN_MAX_ANGLE_DEG` | `50` | R7 ボンク | implementation choice | Tip clean-landing angle limit; report names shallow angle as bonk condition but withholds exact angle |
| `CHARGED_STEEP_SLOPE_DEG` | `35` | R7 ボンク | implementation choice | Steep-slope threshold where charged angle tolerance tightens; report R7 describes behavior qualitatively |
| `CHARGED_STEEP_ALIGN_PENALTY_DEG` | `10` | R7 ボンク | implementation choice | Lowers charged steep-slope tip limit from 50° to 40° |
| `OUCH_BODY_LINEAR_KEEP` | `0` | R7 ボンク | report value | Bonk resets velocity to zero |
| `OUCH_GLANCING_LINEAR_KEEP` | `0` | R7 ボンク | report value | Bonk resets velocity to zero |
| `OUCH_RECOIL_SPEED_M_PER_SEC` | `(0.36 × 100) / (44 / 1.5) ≈ 1.227273` | R7 ボンク | implementation choice | Weak recoil magnitude not given in report; equivalent to Rapier 0.36 m/s |
| `OUCH_TUMBLE_ANGULAR_IMPULSE_DEG_PER_SEC` | `180` | R7 ボンク | implementation choice | Tumble angular velocity added on body hit |
| `TORSO_GROUND_CLEARANCE_PX` | `7` | R5 接地圧縮フェーズ | implementation choice | Geometric torso/ground clearance margin in px |
| `SAFE_MIN_JOINT_LENGTH_PX` | `24` | R5 接地圧縮フェーズ | implementation choice | `PLAYER_HEIGHT / 2 - TIP_RADIUS + TORSO_GROUND_CLEARANCE_PX` |
| `MAX_COMPRESSION_PX` | `22` | R5 接地圧縮フェーズ | implementation choice | `BODY_TO_TIP_PX - SAFE_MIN_JOINT_LENGTH_PX` |
| `SPRING_CHARGE_STIFFNESS` | `20000` | R5 接地圧縮フェーズ | implementation choice | Contact compression spring stiffness |
| `SPRING_CHARGE_DAMPING` | `400` | R5 接地圧縮フェーズ | implementation choice | Contact compression damping |
| `SPRING_LAUNCH_STIFFNESS` | `2600` | R5 接地圧縮フェーズ | implementation choice | Launch spring stiffness |
| `SPRING_LAUNCH_DAMPING` | `4` | R5 接地圧縮フェーズ | implementation choice | Launch spring damping |
| `SPRING_MOTOR_MAX_FORCE` | `20000` | R5 接地圧縮フェーズ | implementation choice | Joint motor maximum force |
| `UNCHARGED_COMPRESSION_PX` | `14` | R5 接地圧縮フェーズ | implementation choice | Uncharged compression px |
| `CHARGED_COMPRESSION_PX` | `18` | R5 接地圧縮フェーズ | implementation choice | Charged compression px |
| `BOOST_COMPRESSION_PX` | `22` | R5 接地圧縮フェーズ | implementation choice | Boost compression px |
| `JUMP_PRE_LANDING_BUFFER_MS` | `120` | R5 接地圧縮フェーズ | implementation choice | Pre-landing jump input buffer in ms |
| `CHARGE_FULL_MS` | `45` | R5 接地圧縮フェーズ | implementation choice | Full-charge time 45 ms (longer than a 3-step early release) |
| `BOUNCE_ANGULAR_KEEP` | `0.7` | R6 回転慣性 | implementation choice | Spin fraction retained on bounce/launch |
| `TIP_PIVOT_MAX_SLOPE_DEG` | `55` | R5 接地圧縮フェーズ | implementation choice | Max slope angle for locking the tip pivot during contact |
| `TIP_PIVOT_MAX_FORCE_N` | `60` | R5 接地圧縮フェーズ | implementation choice | Tip pivot lateral force limit in N |
| `OUCH_FLASH_MS` | `260` | R7 ボンク | implementation choice | Bonk flash duration in ms |
| `TERRAIN_MIN_EDGE_PX` | `2` | — (implementation base) | implementation choice | Minimum terrain polyline edge length in px |
| `KILL_PLANE_MARGIN` | `80` | — (implementation base) | implementation choice | Margin outside stage bounds before respawn in px |
| `CAMERA_PAN_SPEED` | `420` | — (implementation base) | implementation choice | Manual camera pan speed |
| `CAMERA_PAN_LIMIT` | `320` | — (implementation base) | implementation choice | Manual camera pan limit |
| `W_S_CAMERA_PAN` | `true` | — (implementation base) | implementation choice | Enable W/S camera pan |
| `GRID_CELL_PX` | `40` | — (implementation base) | implementation choice | Memory grid cell size in px |
| `GRID_MIN_X` | `-4000` | — (implementation base) | implementation choice | Memory grid minimum X |
| `GRID_MAX_X` | `6000` | — (implementation base) | implementation choice | Memory grid maximum X |
| `GRID_MIN_Y` | `-4000` | — (implementation base) | implementation choice | Memory grid minimum Y |
| `GRID_MAX_Y` | `4000` | — (implementation base) | implementation choice | Memory grid maximum Y |

## Out of scope

- Ice mode
- Puzzle mode
- 720° / 645° mode
- FPS cap (Sleep() stutter, 240 FPS operation, low-FPS slow motion)
- Skipless (12-bit checksum 4095)
- Forced-bonk attributes (Flag8, thorns, cannon lid, etc.)
- Mushroom rebound maximum 73 m cap
- Egg jump special case (horizontal speed addition when landing sideways)
