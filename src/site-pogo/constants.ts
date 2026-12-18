export const FIXED_STEP_HZ = 120;
export const FIXED_STEP_MS = 1000 / FIXED_STEP_HZ;
export const FIXED_STEP_SEC = 1 / FIXED_STEP_HZ;
export const PHYSICS_SUBSTEPS = 2;
export const MAX_FRAME_DT_MS = 50;
export const MAX_PHYSICS_STEPS_PER_FRAME = 8;

export const PIXELS_PER_METER = 100;

export const PLAYER_WIDTH = 18;
export const PLAYER_HEIGHT = 44;
export const BODY_TO_TIP_PX = 46;
export const TIP_RADIUS = 5;
export const TORSO_MASS_KG = 1;
export const STICK_MASS_KG = 0.15;
export const BODY_FRICTION = 0.45;
export const TIP_FRICTION = 0.05;

export const REPORT_BODY_HEIGHT_M = 1.5;
export const REPORT_PX_PER_M = PLAYER_HEIGHT / REPORT_BODY_HEIGHT_M;
export const REPORT_GRAVITY_M_PER_SEC2 = (2 * 57) / (1.7 * 1.7);
export const JUMP_RHYTHM_GRAVITY_SCALE = 0.75;
export const GRAVITY_PX_PER_SEC2 =
  REPORT_GRAVITY_M_PER_SEC2 * REPORT_PX_PER_M * JUMP_RHYTHM_GRAVITY_SCALE;
export const GRAVITY_M_PER_SEC2 = GRAVITY_PX_PER_SEC2 / PIXELS_PER_METER;

export const LAUNCH_STICK_WEIGHT = 0.8125;
export const LAUNCH_NORMAL_WEIGHT = 0.1875;

export const AIR_DRAG_X_PER_SEC = 0.4;
export const AIR_DRAG_Y_PER_SEC = 0.2;

export const BOOST_ROTATION_DEGREES = 285;
export const BOOST_BURST_PARTICLE_COUNT = 36;
export const BOOST_BURST_DURATION_MS = 560;
export const BOOST_SPARK_COUNT = 24;
export const BOOST_SPARK_LIFETIME_MS = 360;
export const BOOST_SPARK_COLOR: readonly [number, number, number] = [
  1, 0.98, 0.72,
];

export const CHARGED_APEX_M = 5;
export const CHARGED_APEX_PX = CHARGED_APEX_M * REPORT_PX_PER_M;
export const BOOST_MIN_APEX_M = 6;
export const BOOST_MIN_APEX_PX = BOOST_MIN_APEX_M * REPORT_PX_PER_M;
export const NORMAL_REBOUND_HEIGHT_RATIO = 0.5;
export const BOOST_REBOUND_HEIGHT_RATIO = 0.8;
export const UNCHARGED_APEX_BODY_HEIGHTS = 2;
export const UNCHARGED_APEX_PX = PLAYER_HEIGHT * UNCHARGED_APEX_BODY_HEIGHTS;

export const GROUND_CONTACT_BASE_MS = 200;
export const GROUND_CONTACT_MAX_MS = 200;
export const GROUND_CONTACT_FALL_MS_PER_100_PX_PER_SEC = 0;

export const ROTATION_MAX_DEG_PER_SEC = 500;

export const PLANTED_LEAN_MAX_DEG = 88;
export const BONK_BOUNCE_RESTITUTION = 0.5;
export const BONK_MIN_NORMAL_SPEED = Math.sqrt(2 * GRAVITY_M_PER_SEC2 * 0.4);
export const BONK_SPIN_DEG_PER_SEC = 240;
export const BONK_JUMP_LOCK_MS = (8 / 16) * 1000;

export const TORSO_GROUND_CLEARANCE_PX = 7;
export const SAFE_MIN_JOINT_LENGTH_PX =
  PLAYER_HEIGHT / 2 - TIP_RADIUS + TORSO_GROUND_CLEARANCE_PX;
export const MAX_COMPRESSION_PX = BODY_TO_TIP_PX - SAFE_MIN_JOINT_LENGTH_PX;
export const SPRING_CHARGE_STIFFNESS = 320;
export const SPRING_CHARGE_DAMPING = 36;
export const SPRING_LAUNCH_STIFFNESS = 60;
export const SPRING_LAUNCH_DAMPING = 6;
export const SPRING_MOTOR_MAX_FORCE = 20_000;

export const UNCHARGED_COMPRESSION_PX = 14;
export const CHARGED_COMPRESSION_PX = 18;
export const BOOST_COMPRESSION_PX = 22;

export const JUMP_PRE_LANDING_BUFFER_MS = 120;
export const CHARGE_FULL_MS = 52.5;

export const OUCH_FLASH_MS = 260;

export const TERRAIN_MIN_EDGE_PX = 2;

export const KILL_PLANE_MARGIN = 80;
export const CAMERA_PAN_SPEED = 420;
export const CAMERA_PAN_LIMIT = 320;
export const CAMERA_ZOOM = 0.6;
export const W_S_CAMERA_PAN = true;

export const GRID_CELL_PX = 40;
export const GRID_MIN_X = -4000;
export const GRID_MAX_X = 6000;
export const GRID_MIN_Y = -4000;
export const GRID_MAX_Y = 4000;

export const MODEL_CANVAS_SIZE_PX = 180;
export const MODEL_YAW_RAD = 0;
export const MODEL_MAX_COMPRESSION_OFFSET = 0.18;
