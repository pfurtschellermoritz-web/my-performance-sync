import { align, text_style } from '@zos/ui'
import { px } from '@zos/utils'

export const COLORS = {
  BG_CARD: 0x1a1f2b,
  BG_CARD_SUBTLE: 0x141821,
  PRIMARY: 0x1d7dfa,
  PRIMARY_PRESS: 0x155ec0,
  SECONDARY: 0x2b3447,
  SECONDARY_PRESS: 0x3b4760,
  TEXT_PRIMARY: 0xffffff,
  TEXT_MUTED: 0x9aa6b2,
  STATUS_IDLE: 0x9aa6b2,
  STATUS_BUSY: 0xf5b942,
  STATUS_OK: 0x2ecc71,
  STATUS_ERROR: 0xff5c5c,
}

export const TITLE_STYLE = {
  x: px(50),
  y: px(42),
  w: px(380),
  h: px(40),
  color: COLORS.TEXT_PRIMARY,
  text_size: px(28),
  align_h: align.CENTER_H,
  align_v: align.CENTER_V,
  text_style: text_style.NONE,
}

export const SUBTITLE_STYLE = {
  x: px(60),
  y: px(82),
  w: px(360),
  h: px(28),
  color: COLORS.TEXT_MUTED,
  text_size: px(20),
  align_h: align.CENTER_H,
  align_v: align.CENTER_V,
  text_style: text_style.NONE,
}

export const STATUS_CARD_BG = {
  x: px(44),
  y: px(120),
  w: px(392),
  h: px(138),
  radius: px(20),
  color: COLORS.BG_CARD,
}

export const STATUS_TITLE_STYLE = {
  x: px(60),
  y: px(132),
  w: px(360),
  h: px(34),
  color: COLORS.STATUS_IDLE,
  text_size: px(24),
  align_h: align.CENTER_H,
  align_v: align.CENTER_V,
  text_style: text_style.NONE,
}

export const STATUS_DETAIL_STYLE = {
  x: px(60),
  y: px(168),
  w: px(360),
  h: px(52),
  color: COLORS.TEXT_PRIMARY,
  text_size: px(20),
  align_h: align.CENTER_H,
  align_v: align.CENTER_V,
  text_style: text_style.WRAP,
}

export const STATUS_TIME_STYLE = {
  x: px(60),
  y: px(222),
  w: px(360),
  h: px(28),
  color: COLORS.TEXT_MUTED,
  text_size: px(18),
  align_h: align.CENTER_H,
  align_v: align.CENTER_V,
  text_style: text_style.NONE,
}

export const PRIMARY_BUTTON_STYLE = {
  x: px(56),
  y: px(274),
  w: px(368),
  h: px(64),
  radius: px(32),
  normal_color: COLORS.PRIMARY,
  press_color: COLORS.PRIMARY_PRESS,
  color: COLORS.TEXT_PRIMARY,
  text_size: px(24),
  text: 'Daten erfassen & senden',
}

export const PING_BUTTON_STYLE = {
  x: px(56),
  y: px(352),
  w: px(368),
  h: px(56),
  radius: px(28),
  normal_color: COLORS.SECONDARY,
  press_color: COLORS.SECONDARY_PRESS,
  color: COLORS.TEXT_PRIMARY,
  text_size: px(22),
  text: 'Verbindung testen (Ping)',
}

export const LOCAL_BUTTON_STYLE = {
  x: px(56),
  y: px(420),
  w: px(368),
  h: px(52),
  radius: px(26),
  normal_color: COLORS.BG_CARD,
  press_color: COLORS.SECONDARY_PRESS,
  color: COLORS.TEXT_MUTED,
  text_size: px(20),
  text: 'Nur Sensoren aktualisieren',
}

export const METRICS_HEADER_STYLE = {
  x: px(44),
  y: px(494),
  w: px(392),
  h: px(34),
  color: COLORS.TEXT_PRIMARY,
  text_size: px(24),
  align_h: align.CENTER_H,
  align_v: align.CENTER_V,
  text_style: text_style.NONE,
}

export const METRICS_CARD_BG = {
  x: px(44),
  y: px(536),
  w: px(392),
  h: px(400),
  radius: px(20),
  color: COLORS.BG_CARD,
}

export const METRICS_TEXT_STYLE = {
  x: px(62),
  y: px(552),
  w: px(356),
  h: px(370),
  color: COLORS.TEXT_PRIMARY,
  text_size: px(20),
  align_h: align.LEFT,
  align_v: align.TOP,
  text_style: text_style.WRAP,
}

export const NOTES_CARD_BG = {
  x: px(44),
  y: px(952),
  w: px(392),
  h: px(152),
  radius: px(20),
  color: COLORS.BG_CARD_SUBTLE,
}

export const NOTES_TEXT_STYLE = {
  x: px(62),
  y: px(966),
  w: px(356),
  h: px(124),
  color: COLORS.TEXT_MUTED,
  text_size: px(18),
  align_h: align.LEFT,
  align_v: align.TOP,
  text_style: text_style.WRAP,
}

export const AUTOSYNC_BUTTON_STYLE = {
  x: px(56),
  y: px(1120),
  w: px(368),
  h: px(58),
  radius: px(29),
  normal_color: COLORS.SECONDARY,
  press_color: COLORS.SECONDARY_PRESS,
  color: COLORS.TEXT_PRIMARY,
  text_size: px(21),
  text: 'Auto-Sync testen',
}

export const BOTTOM_SPACER_STYLE = {
  x: px(0),
  y: px(1192),
  w: px(480),
  h: px(70),
  color: 0x000000,
}

