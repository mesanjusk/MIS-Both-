import PropTypes from 'prop-types';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AppBar,
  Avatar,
  Box,
  Button,
  ButtonBase,
  Chip,
  Collapse,
  Dialog,
  Divider,
  Drawer,
  IconButton,
  InputAdornment,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Popover,
  Stack,
  TextField,
  Toolbar,
  Tooltip,
  Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';

import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import KeyboardArrowDownRoundedIcon from '@mui/icons-material/KeyboardArrowDownRounded';
import LogoutRoundedIcon from '@mui/icons-material/LogoutRounded';
import HomeRoundedIcon from '@mui/icons-material/HomeRounded';
import DashboardCustomizeRoundedIcon from '@mui/icons-material/DashboardCustomizeRounded';
import MenuRoundedIcon from '@mui/icons-material/MenuRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import AssignmentRoundedIcon from '@mui/icons-material/AssignmentRounded';
import ReceiptLongRoundedIcon from '@mui/icons-material/ReceiptLongRounded';
import PrecisionManufacturingRoundedIcon from '@mui/icons-material/PrecisionManufacturingRounded';
import PaymentsRoundedIcon from '@mui/icons-material/PaymentsRounded';
import ForumRoundedIcon from '@mui/icons-material/ForumRounded';
import AdminPanelSettingsRoundedIcon from '@mui/icons-material/AdminPanelSettingsRounded';
import BoltRoundedIcon from '@mui/icons-material/BoltRounded';

import { useAuth } from '../context/AuthContext';
import { ROUTES } from '../constants/routes';
import { useNavMenu, pathMatches } from '../hooks/useNavMenu';
import { useNavCustomize } from '../hooks/useNavCustomize';
import { usePageToggles } from '../hooks/usePageToggles';
import { QUICK_ACTIONS, QUICK_LINKS, QUICK_PAGES, visibleQuickEntries } from '../constants/quickActions';
import { SIDEBAR_GROUPS } from '../constants/sidebarMenu';
import { useDashboardCustomize } from '../Pages/Layout';
import AttendanceStatus from './dashboard/AttendanceStatus';
import { LIVE_RELEASE } from '../utils/liveRelease';

export const NAVBAR_HEIGHT = 56;

/** Sections with more items than this open as a multi-column mega menu. */
const MEGA_MENU_THRESHOLD = 9;

const SECTION_ICONS = {
  home: <HomeRoundedIcon fontSize="small" />,
  'my-work': <AssignmentRoundedIcon fontSize="small" />,
  orders: <ReceiptLongRoundedIcon fontSize="small" />,
  production: <PrecisionManufacturingRoundedIcon fontSize="small" />,
  money: <PaymentsRoundedIcon fontSize="small" />,
  communicate: <ForumRoundedIcon fontSize="small" />,
  admin: <AdminPanelSettingsRoundedIcon fontSize="small" />,
};

export function shouldShowGlobalBack(pathname) {
  return ![ROUTES.HOME, ROUTES.DASHBOARD].includes(pathname);
}

/** Whether any destination in `section` is the current page. */
export function isSectionActive(section, pathname) {
  if (section.directPath) return pathname === section.directPath;
  return section.items.some((item) => pathMatches(pathname, item.path));
}

const navButtonSx = (active, open) => (t) => ({
  position: 'relative',
  height: NAVBAR_HEIGHT,
  px: 1.25,
  minWidth: 0,
  borderRadius: 0,
  fontSize: '0.8rem',
  fontWeight: active ? 700 : 600,
  textTransform: 'none',
  whiteSpace: 'nowrap',
  color: active || open ? t.palette.primary.main : t.palette.text.secondary,
  bgcolor: open ? alpha(t.palette.primary.main, 0.05) : 'transparent',
  '& .MuiButton-startIcon': { mr: 0.6, display: { md: 'none', xl: 'inherit' } },
  '& .MuiButton-endIcon': { ml: 0.25 },
  '&::after': {
    content: '""',
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 0,
    height: 2.5,
    borderRadius: '3px 3px 0 0',
    bgcolor: t.palette.primary.main,
    transform: active ? 'scaleX(1)' : 'scaleX(0)',
    transition: 'transform 0.2s ease',
  },
  '&:hover': {
    bgcolor: alpha(t.palette.primary.main, 0.05),
    color: t.palette.text.primary,
  },
});

/** One link inside a dropdown or mega menu. */
function MenuLink({ item, selected, onSelect }) {
  return (
    <MenuItem
      dense
      selected={selected}
      onClick={() => onSelect(item.path)}
      sx={(t) => ({
        fontSize: '0.82rem',
        fontWeight: selected ? 700 : 500,
        gap: 1.1,
        borderRadius: 1.5,
        mx: 0.5,
        py: 0.7,
        '&.Mui-selected': { bgcolor: alpha(t.palette.primary.main, 0.08), color: t.palette.primary.main },
        '&.Mui-selected:hover': { bgcolor: alpha(t.palette.primary.main, 0.12) },
      })}
    >
      <Box sx={{ color: selected ? 'primary.main' : 'text.secondary', display: 'flex', fontSize: 16 }}>{item.icon}</Box>
      {item.label}
    </MenuItem>
  );
}

MenuLink.propTypes = {
  item: PropTypes.shape({ path: PropTypes.string, label: PropTypes.string, icon: PropTypes.node }).isRequired,
  selected: PropTypes.bool,
  onSelect: PropTypes.func.isRequired,
};

const kbdSx = {
  fontFamily: 'inherit',
  fontSize: '0.66rem',
  fontWeight: 700,
  px: 0.6,
  py: 0.1,
  borderRadius: 0.75,
  border: '1px solid',
  borderColor: 'divider',
  color: 'text.disabled',
  whiteSpace: 'nowrap',
};

const groupHeadingSx = {
  fontSize: '0.62rem',
  fontWeight: 800,
  color: 'text.disabled',
  textTransform: 'uppercase',
  letterSpacing: 0.9,
  px: 2,
  pt: 1,
  pb: 0.4,
};

/** A top-level heading that opens a dropdown, or a mega menu for large sections. */
function NavSection({ section, pathname, onNavigate }) {
  const [anchorEl, setAnchorEl] = useState(null);
  const open = Boolean(anchorEl);
  const active = isSectionActive(section, pathname);
  const mega = section.items.length > MEGA_MENU_THRESHOLD && section.groups.length > 1;

  const close = () => setAnchorEl(null);
  const select = (path) => { close(); onNavigate(path); };

  const button = (
    <Button
      size="small"
      aria-haspopup="true"
      aria-expanded={open ? 'true' : undefined}
      startIcon={SECTION_ICONS[section.section]}
      endIcon={(
        <KeyboardArrowDownRoundedIcon
          sx={{ fontSize: '16px !important', transition: 'transform 0.15s', transform: open ? 'rotate(180deg)' : 'none' }}
        />
      )}
      onClick={(e) => setAnchorEl(e.currentTarget)}
      sx={navButtonSx(active, open)}
    >
      {section.label}
    </Button>
  );

  const paperSx = {
    borderRadius: 2.5,
    border: '1px solid',
    borderColor: 'divider',
    boxShadow: '0 12px 32px rgba(15, 23, 42, 0.12)',
    mt: 0.25,
  };

  if (mega) {
    return (
      <>
        {button}
        <Popover
          open={open}
          anchorEl={anchorEl}
          onClose={close}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
          transformOrigin={{ vertical: 'top', horizontal: 'left' }}
          PaperProps={{ sx: { ...paperSx, maxWidth: 'min(920px, calc(100vw - 32px))', maxHeight: '75vh' } }}
        >
          <Box sx={{ px: 2, pt: 1.5, pb: 0.5 }}>
            <Typography sx={{ fontWeight: 800, fontSize: '0.9rem' }}>{section.label}</Typography>
          </Box>
          <Divider />
          <Box
            role="menu"
            sx={{
              // Masonry columns: long groups flow on instead of leaving gaps.
              columnCount: Math.min(section.groups.length, 3),
              columnWidth: 220,
              columnGap: 8,
              width: Math.min(section.groups.length, 3) * 240,
              maxWidth: '100%',
              p: 1,
            }}
          >
            {section.groups.map((group) => (
              <Box key={group.label} sx={{ pb: 0.75, breakInside: 'avoid' }}>
                <Typography sx={groupHeadingSx}>{group.label}</Typography>
                {group.items.map((item) => (
                  <MenuLink key={item.path} item={item} selected={pathMatches(pathname, item.path)} onSelect={select} />
                ))}
              </Box>
            ))}
          </Box>
        </Popover>
      </>
    );
  }

  return (
    <>
      {button}
      <Menu
        anchorEl={anchorEl}
        open={open}
        onClose={close}
        anchorOrigin={{ horizontal: 'left', vertical: 'bottom' }}
        transformOrigin={{ horizontal: 'left', vertical: 'top' }}
        disableAutoFocusItem
        MenuListProps={{ dense: true, sx: { minWidth: 230, py: 0.5 } }}
        PaperProps={{ sx: paperSx }}
      >
        {section.groups.map((group, gi) => [
          gi > 0 && <Divider key={`${group.label}-divider`} sx={{ my: 0.5 }} />,
          section.groups.length > 1 && (
            <Typography key={`${group.label}-heading`} sx={groupHeadingSx}>{group.label}</Typography>
          ),
          ...group.items.map((item) => (
            <MenuLink key={item.path} item={item} selected={pathMatches(pathname, item.path)} onSelect={select} />
          )),
        ])}
      </Menu>
    </>
  );
}

NavSection.propTypes = {
  section: PropTypes.object.isRequired,
  pathname: PropTypes.string.isRequired,
  onNavigate: PropTypes.func.isRequired,
};

/** Every reachable page in one flat list, for quick-find. */
function flattenMenu(sections) {
  const seen = new Set();
  const out = [];
  for (const section of sections) {
    if (section.directPath && !seen.has(section.directPath)) {
      seen.add(section.directPath);
      out.push({ path: section.directPath, label: section.label, icon: SECTION_ICONS[section.section], trail: section.label });
    }
    for (const item of section.items) {
      if (seen.has(item.path)) continue;
      seen.add(item.path);
      out.push({ ...item, trail: `${section.label} › ${item.groupLabel}` });
    }
  }
  return out;
}

export function filterMenu(entries, query) {
  const q = query.trim().toLowerCase();
  if (!q) return entries;
  const terms = q.split(/\s+/);
  return entries.filter((entry) => {
    const haystack = `${entry.label} ${entry.trail}`.toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

/** Ctrl/⌘+K page finder over the whole menu. */
function QuickFind({ open, onClose, entries, onNavigate }) {
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const listRef = useRef(null);
  const results = useMemo(() => filterMenu(entries, query), [entries, query]);

  useEffect(() => { if (open) { setQuery(''); setCursor(0); } }, [open]);
  useEffect(() => { setCursor(0); }, [query]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${cursor}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  const go = (entry) => { if (!entry) return; onClose(); onNavigate(entry.path); };

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => Math.min(c + 1, results.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => Math.max(c - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); go(results[cursor]); }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      fullWidth
      maxWidth="sm"
      PaperProps={{ sx: { borderRadius: 3, position: 'absolute', top: { xs: 16, sm: '12vh' }, m: { xs: 1, sm: 4 } } }}
    >
      <Box sx={{ p: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
        <TextField
          autoFocus
          fullWidth
          size="small"
          placeholder="Search pages…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          inputProps={{ 'aria-label': 'Search pages' }}
          InputProps={{
            startAdornment: <InputAdornment position="start"><SearchRoundedIcon fontSize="small" /></InputAdornment>,
            endAdornment: <InputAdornment position="end"><Box component="kbd" sx={kbdSx}>Esc</Box></InputAdornment>,
          }}
        />
      </Box>
      <List ref={listRef} dense sx={{ maxHeight: '55vh', overflowY: 'auto', py: 0.5 }}>
        {results.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ px: 2.5, py: 3, textAlign: 'center' }}>
            No pages match “{query}”.
          </Typography>
        )}
        {results.map((entry, index) => (
          <ListItemButton
            key={entry.path}
            data-index={index}
            selected={index === cursor}
            onMouseEnter={() => setCursor(index)}
            onClick={() => go(entry)}
            sx={{ mx: 1, borderRadius: 1.5 }}
          >
            <ListItemIcon sx={{ minWidth: 34, color: 'text.secondary' }}>{entry.icon}</ListItemIcon>
            <ListItemText
              primary={entry.label}
              secondary={entry.trail}
              primaryTypographyProps={{ fontSize: '0.86rem', fontWeight: 600 }}
              secondaryTypographyProps={{ fontSize: '0.7rem' }}
            />
          </ListItemButton>
        ))}
      </List>
    </Dialog>
  );
}

QuickFind.propTypes = {
  open: PropTypes.bool.isRequired,
  onClose: PropTypes.func.isRequired,
  entries: PropTypes.array.isRequired,
  onNavigate: PropTypes.func.isRequired,
};

/** The full menu for phones and tablets, where the headings do not fit. */
function MobileMenu({ open, onClose, sections, pathname, onNavigate, onSearch }) {
  const [expanded, setExpanded] = useState(null);

  useEffect(() => {
    if (open) setExpanded(sections.find((s) => !s.directPath && isSectionActive(s, pathname))?.section ?? null);
  }, [open, sections, pathname]);

  const go = (path) => { onClose(); onNavigate(path); };

  return (
    <Drawer
      anchor="left"
      open={open}
      onClose={onClose}
      ModalProps={{ keepMounted: true }}
      PaperProps={{ sx: { width: 300, maxWidth: '86vw' } }}
    >
      <Stack direction="row" alignItems="center" sx={{ px: 2, height: NAVBAR_HEIGHT, borderBottom: '1px solid', borderColor: 'divider' }}>
        <Brand alwaysShowName onClick={() => go(ROUTES.HOME)} />
        <Box sx={{ flex: 1 }} />
        <IconButton size="small" aria-label="Close menu" onClick={onClose}><CloseRoundedIcon fontSize="small" /></IconButton>
      </Stack>
      <Box sx={{ p: 1.5 }}>
        <Button
          fullWidth
          variant="outlined"
          color="inherit"
          startIcon={<SearchRoundedIcon />}
          onClick={() => { onClose(); onSearch(); }}
          sx={{ justifyContent: 'flex-start', textTransform: 'none', color: 'text.secondary', borderColor: 'divider', borderRadius: 2 }}
        >
          Search pages…
        </Button>
      </Box>
      <List component="nav" dense sx={{ px: 1, pb: 2, overflowY: 'auto' }}>
        {sections.map((section) => {
          const active = isSectionActive(section, pathname);
          if (section.directPath) {
            return (
              <ListItemButton key={section.section} selected={active} onClick={() => go(section.directPath)} sx={{ borderRadius: 2, mb: 0.25 }}>
                <ListItemIcon sx={{ minWidth: 36, color: active ? 'primary.main' : 'text.secondary' }}>{SECTION_ICONS[section.section]}</ListItemIcon>
                <ListItemText primary={section.label} primaryTypographyProps={{ fontWeight: 700, fontSize: '0.88rem' }} />
              </ListItemButton>
            );
          }
          const isOpen = expanded === section.section;
          return (
            <Box key={section.section} sx={{ mb: 0.25 }}>
              <ListItemButton onClick={() => setExpanded(isOpen ? null : section.section)} sx={{ borderRadius: 2 }}>
                <ListItemIcon sx={{ minWidth: 36, color: active ? 'primary.main' : 'text.secondary' }}>{SECTION_ICONS[section.section]}</ListItemIcon>
                <ListItemText
                  primary={section.label}
                  primaryTypographyProps={{ fontWeight: 700, fontSize: '0.88rem', color: active ? 'primary.main' : 'text.primary' }}
                />
                <KeyboardArrowDownRoundedIcon fontSize="small" sx={{ color: 'text.disabled', transition: 'transform 0.15s', transform: isOpen ? 'rotate(180deg)' : 'none' }} />
              </ListItemButton>
              <Collapse in={isOpen} timeout="auto" unmountOnExit>
                {section.groups.map((group) => (
                  <Box key={group.label} sx={{ pl: 1 }}>
                    {section.groups.length > 1 && <Typography sx={{ ...groupHeadingSx, pl: 2.5 }}>{group.label}</Typography>}
                    {group.items.map((item) => {
                      const selected = pathMatches(pathname, item.path);
                      return (
                        <ListItemButton key={item.path} selected={selected} onClick={() => go(item.path)} sx={{ borderRadius: 2, pl: 2.5, py: 0.5 }}>
                          <ListItemIcon sx={{ minWidth: 30, color: selected ? 'primary.main' : 'text.secondary' }}>{item.icon}</ListItemIcon>
                          <ListItemText primary={item.label} primaryTypographyProps={{ fontSize: '0.84rem', fontWeight: selected ? 700 : 500 }} />
                        </ListItemButton>
                      );
                    })}
                  </Box>
                ))}
              </Collapse>
            </Box>
          );
        })}
      </List>
    </Drawer>
  );
}

MobileMenu.propTypes = {
  open: PropTypes.bool.isRequired,
  onClose: PropTypes.func.isRequired,
  sections: PropTypes.array.isRequired,
  pathname: PropTypes.string.isRequired,
  onNavigate: PropTypes.func.isRequired,
  onSearch: PropTypes.func.isRequired,
};

const ALL_MENU_PATHS = new Set(SIDEBAR_GROUPS.flatMap((g) => g.items.map((i) => i.path)));

/**
 * Resolve the Quick menu (former right sidebar and footer) for the signed-in
 * user. A page that is in the main menu but hidden from this user there (role,
 * group or hidden-item rules) is hidden here too.
 */
function useQuickMenu(sections) {
  const { permissions } = useAuth();
  const { prefs } = useNavCustomize();
  const { isPageDisabled } = usePageToggles();
  return useMemo(() => {
    const visibleMenuPaths = new Set(sections.flatMap((s) => [s.directPath, ...s.items.map((i) => i.path)]));
    const isPathBlocked = (path) => ALL_MENU_PATHS.has(path) && !visibleMenuPaths.has(path);
    const base = { isPageDisabled, isPathBlocked };
    const actions = visibleQuickEntries(QUICK_ACTIONS, {
      ...base,
      adminHidden: permissions?.rightActionsHidden || [],
      userHidden: prefs.rightActionsHidden || [],
    });
    const links = visibleQuickEntries(QUICK_LINKS, {
      ...base,
      adminHidden: permissions?.rightLinksHidden || [],
      userHidden: prefs.rightLinksHidden || [],
    });
    const shown = new Set([...actions, ...links].map((e) => e.path));
    const pages = visibleQuickEntries(QUICK_PAGES, {
      ...base,
      adminHidden: permissions?.footerHidden || [],
      userHidden: prefs.footerHidden || [],
      excludePaths: shown,
    });
    return { actions, links, pages };
  }, [sections, permissions, prefs, isPageDisabled]);
}

/** "Quick" button: one-click actions as tiles, shortcuts and more pages. */
function QuickMenu({ actions, links, pages, pathname, onNavigate }) {
  const [anchorEl, setAnchorEl] = useState(null);
  const open = Boolean(anchorEl);
  if (!actions.length && !links.length && !pages.length) return null;

  const close = () => setAnchorEl(null);
  const run = (entry) => {
    close();
    onNavigate(entry.path);
  };

  return (
    <>
      <Tooltip title="Quick actions and shortcuts">
        <Button
          aria-label="Quick menu"
          aria-haspopup="true"
          aria-expanded={open ? 'true' : undefined}
          onClick={(e) => setAnchorEl(e.currentTarget)}
          startIcon={<BoltRoundedIcon fontSize="small" />}
          sx={(t) => ({
            textTransform: 'none',
            fontWeight: 700,
            fontSize: '0.78rem',
            height: 34,
            px: { xs: 0.75, md: 1.25 },
            minWidth: 0,
            borderRadius: 2,
            color: t.palette.primary.main,
            bgcolor: alpha(t.palette.primary.main, open ? 0.14 : 0.08),
            '& .MuiButton-startIcon': { mr: { xs: 0, md: 0.5 } },
            '&:hover': { bgcolor: alpha(t.palette.primary.main, 0.14) },
          })}
        >
          <Box component="span" sx={{ display: { xs: 'none', md: 'inline' } }}>Quick</Box>
        </Button>
      </Tooltip>
      <Popover
        open={open}
        anchorEl={anchorEl}
        onClose={close}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        PaperProps={{
          sx: {
            width: 340,
            maxWidth: 'calc(100vw - 16px)',
            borderRadius: 2.5,
            border: '1px solid',
            borderColor: 'divider',
            boxShadow: '0 12px 32px rgba(15, 23, 42, 0.12)',
            mt: 0.75,
          },
        }}
      >
        {!!actions.length && (
          <Box sx={{ p: 1.25 }}>
            <Typography sx={{ ...groupHeadingSx, px: 0.5, pt: 0 }}>Actions</Typography>
            <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 0.75 }}>
              {actions.map((a) => (
                <ButtonBase
                  key={a.label}
                  onClick={() => run(a)}
                  sx={(t) => {
                    const c = t.palette[a.color]?.main || t.palette.primary.main;
                    return {
                      flexDirection: 'column',
                      gap: 0.5,
                      py: 1.1,
                      px: 0.5,
                      borderRadius: 2,
                      border: `1px solid ${alpha(c, 0.18)}`,
                      bgcolor: alpha(c, 0.06),
                      color: c,
                      transition: 'background 0.15s, transform 0.15s',
                      '&:hover': { bgcolor: alpha(c, 0.12), transform: 'translateY(-1px)' },
                    };
                  }}
                >
                  {a.icon}
                  <Typography sx={{ fontSize: '0.7rem', fontWeight: 700, color: 'text.primary', textAlign: 'center', lineHeight: 1.15 }}>
                    {a.label}
                  </Typography>
                </ButtonBase>
              ))}
            </Box>
          </Box>
        )}
        {!!actions.length && !!links.length && <Divider />}
        {!!links.length && (
          <Box sx={{ py: 0.75 }}>
            <Typography sx={{ ...groupHeadingSx, pt: 0.25 }}>Shortcuts</Typography>
            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
              {links.map((l) => (
                <MenuLink key={l.label} item={l} selected={pathMatches(pathname, l.path)} onSelect={() => run(l)} />
              ))}
            </Box>
          </Box>
        )}
        {(!!actions.length || !!links.length) && !!pages.length && <Divider />}
        {!!pages.length && (
          <Box sx={{ py: 0.75 }}>
            <Typography sx={{ ...groupHeadingSx, pt: 0.25 }}>More pages</Typography>
            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
              {pages.map((l) => (
                <MenuLink key={l.label} item={l} selected={pathMatches(pathname, l.path)} onSelect={() => run(l)} />
              ))}
            </Box>
          </Box>
        )}
      </Popover>
    </>
  );
}

QuickMenu.propTypes = {
  actions: PropTypes.array.isRequired,
  links: PropTypes.array.isRequired,
  pages: PropTypes.array.isRequired,
  pathname: PropTypes.string.isRequired,
  onNavigate: PropTypes.func.isRequired,
};

function Brand({ onClick, alwaysShowName = false }) {
  return (
    <ButtonBase onClick={onClick} aria-label="Go to home" sx={{ borderRadius: 1.5, gap: 1, px: 0.5, py: 0.25, flexShrink: 0 }}>
      <Box
        sx={(t) => ({
          width: 30,
          height: 30,
          borderRadius: 1.75,
          display: 'grid',
          placeItems: 'center',
          color: '#fff',
          fontWeight: 900,
          fontSize: '0.75rem',
          letterSpacing: 0.3,
          background: `linear-gradient(135deg, ${t.palette.primary.main}, ${t.palette.primary.dark})`,
          boxShadow: `0 3px 10px ${alpha(t.palette.primary.main, 0.35)}`,
        })}
      >
        SK
      </Box>
      <Typography noWrap sx={{ fontWeight: 900, fontSize: '0.95rem', color: 'text.primary', letterSpacing: 0.2, display: alwaysShowName ? 'block' : { xs: 'none', sm: 'block' } }}>
        SK Digital
      </Typography>
    </ButtonBase>
  );
}

Brand.propTypes = { onClick: PropTypes.func.isRequired, alwaysShowName: PropTypes.bool };

export default function TopNavbar() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { userName, userGroup, clearAuth } = useAuth();
  const [menuAnchor, setMenuAnchor] = useState(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const dashCtx = useDashboardCustomize();
  const sections = useNavMenu();
  const quick = useQuickMenu(sections);
  const quickFindEntries = useMemo(() => [
    ...flattenMenu(sections),
    ...quick.actions.map((a) => ({ ...a, trail: 'Quick action' })),
    ...quick.pages.map((p) => ({ ...p, trail: 'More pages' })),
  ].filter((e, i, all) => all.findIndex((x) => x.path === e.path) === i), [sections, quick.actions, quick.pages]);

  useEffect(() => {
    if (!userName) navigate(ROUTES.LOGIN);
  }, [navigate, userName]);

  // Ctrl/⌘+K opens quick-find from anywhere.
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleBack = () => {
    // React Router stores the current browser-history index in history.state.
    // When the page was opened directly there may be no previous in-app entry;
    // in that case Home is a safe fallback instead of navigating outside the MIS.
    const historyIndex = Number(window.history.state?.idx);
    if (Number.isFinite(historyIndex) && historyIndex > 0) {
      navigate(-1);
      return;
    }
    navigate(ROUTES.HOME, { replace: true });
  };

  const handleLogout = () => {
    clearAuth();
    navigate(ROUTES.ROOT);
  };

  const showBackButton = shouldShowGlobalBack(pathname);
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');

  return (
    <AppBar
      position="static"
      color="inherit"
      elevation={0}
      sx={(t) => ({
        borderBottom: `1px solid ${t.palette.divider}`,
        background: 'rgba(255,255,255,0.96)',
        backdropFilter: 'blur(16px)',
        boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
      })}
    >
      <Toolbar disableGutters sx={{ minHeight: `${NAVBAR_HEIGHT}px !important`, height: NAVBAR_HEIGHT, px: { xs: 1, md: 1.5 }, gap: 0.5 }}>
        {/* Menu button — below md, where the headings do not fit */}
        <IconButton
          aria-label="Open menu"
          onClick={() => setMobileOpen(true)}
          sx={{ display: { xs: 'inline-flex', md: 'none' }, color: 'text.secondary' }}
        >
          <MenuRoundedIcon />
        </IconButton>

        {/* Global back navigation — every authenticated screen except Home */}
        {showBackButton && (
          <Tooltip title="Back">
            <IconButton
              size="small"
              aria-label="Go back"
              onClick={handleBack}
              sx={(t) => ({
                flexShrink: 0,
                color: 'text.secondary',
                border: `1px solid ${t.palette.divider}`,
                '&:hover': { color: t.palette.primary.main, bgcolor: alpha(t.palette.primary.main, 0.06) },
              })}
            >
              <ArrowBackRoundedIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        )}

        <Brand onClick={() => navigate(ROUTES.HOME)} />

        <Divider orientation="vertical" flexItem sx={{ mx: 1, my: 1.5, display: { xs: 'none', md: 'block' } }} />

        {/* Primary navigation */}
        <Stack
          component="nav"
          aria-label="Main"
          direction="row"
          sx={{ display: { xs: 'none', md: 'flex' }, alignItems: 'stretch', minWidth: 0, overflowX: 'auto', scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' } }}
        >
          {sections.map((section) => (section.directPath ? (
            <Button
              key={section.section}
              size="small"
              startIcon={SECTION_ICONS[section.section]}
              onClick={() => navigate(section.directPath)}
              aria-current={isSectionActive(section, pathname) ? 'page' : undefined}
              sx={navButtonSx(isSectionActive(section, pathname), false)}
            >
              {section.label}
            </Button>
          ) : (
            <NavSection key={section.section} section={section} pathname={pathname} onNavigate={navigate} />
          )))}
        </Stack>

        <Box sx={{ flex: 1 }} />

        {/* Quick find */}
        <Button
          onClick={() => setSearchOpen(true)}
          startIcon={<SearchRoundedIcon fontSize="small" />}
          sx={(t) => ({
            display: { xs: 'none', lg: 'inline-flex' },
            textTransform: 'none',
            color: 'text.secondary',
            fontSize: '0.78rem',
            fontWeight: 500,
            border: `1px solid ${t.palette.divider}`,
            borderRadius: 2,
            px: 1.25,
            height: 34,
            minWidth: 170,
            justifyContent: 'flex-start',
            bgcolor: alpha(t.palette.text.primary, 0.02),
            '&:hover': { bgcolor: alpha(t.palette.primary.main, 0.05), borderColor: alpha(t.palette.primary.main, 0.4) },
          })}
        >
          <Box component="span" sx={{ flex: 1, textAlign: 'left' }}>Search…</Box>
          <Box component="kbd" sx={kbdSx}>
            {isMac ? '⌘K' : 'Ctrl K'}
          </Box>
        </Button>
        <Tooltip title="Search pages">
          <IconButton aria-label="Search pages" onClick={() => setSearchOpen(true)} sx={{ display: { xs: 'inline-flex', lg: 'none' }, color: 'text.secondary' }}>
            <SearchRoundedIcon fontSize="small" />
          </IconButton>
        </Tooltip>

        {/* Quick actions & shortcuts (formerly the right sidebar) */}
        <QuickMenu
          actions={quick.actions}
          links={quick.links}
          pages={quick.pages}
          pathname={pathname}
          onNavigate={navigate}
        />

        {/* Attendance — start/end day, next to the user's name */}
        <Box sx={{ display: { xs: 'none', sm: 'flex' }, mx: 0.5 }}>
          <AttendanceStatus />
        </Box>

        {/* User menu */}
        <ButtonBase
          onClick={(e) => setMenuAnchor(e.currentTarget)}
          aria-label="Account menu"
          sx={(t) => ({ gap: 0.75, px: 0.75, py: 0.4, borderRadius: 2, flexShrink: 0, '&:hover': { bgcolor: t.palette.action.hover } })}
        >
          <Avatar
            sx={(t) => ({
              bgcolor: t.palette.primary.main,
              width: 32,
              height: 32,
              fontSize: '0.7rem',
              fontWeight: 800,
              boxShadow: `0 2px 8px ${alpha(t.palette.primary.main, 0.25)}`,
            })}
          >
            {userName ? userName.slice(0, 2).toUpperCase() : 'NA'}
          </Avatar>
          <Box sx={{ display: { xs: 'none', xl: 'block' }, minWidth: 0, textAlign: 'left' }}>
            <Typography noWrap sx={{ fontSize: '0.76rem', fontWeight: 800, lineHeight: 1.2, maxWidth: 120 }}>
              {userName || 'Guest'}
            </Typography>
            <Typography noWrap sx={{ fontSize: '0.64rem', color: 'text.secondary', lineHeight: 1.1 }}>
              {userGroup || 'User'}
            </Typography>
          </Box>
          <KeyboardArrowDownRoundedIcon sx={{ fontSize: 16, color: 'text.disabled', display: { xs: 'none', sm: 'block' } }} />
        </ButtonBase>

        <Menu
          anchorEl={menuAnchor}
          open={Boolean(menuAnchor)}
          onClose={() => setMenuAnchor(null)}
          transformOrigin={{ horizontal: 'right', vertical: 'top' }}
          anchorOrigin={{ horizontal: 'right', vertical: 'bottom' }}
          PaperProps={{
            sx: { borderRadius: 2.5, border: '1px solid', borderColor: 'divider', minWidth: 220, mt: 0.5, boxShadow: '0 12px 32px rgba(15, 23, 42, 0.12)' },
          }}
        >
          <Box sx={{ px: 2, py: 1.25 }}>
            <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>{userName || 'Guest'}</Typography>
            <Typography variant="caption" color="text.secondary">{userGroup || 'Unknown role'}</Typography>
            <Box sx={{ pt: 1 }}>
              <Chip size="small" variant="outlined" color="success" label={`Live · ${LIVE_RELEASE.label}`} sx={{ fontWeight: 800, fontSize: 11 }} />
              {LIVE_RELEASE.sha && (
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.35 }}>
                  Build: {LIVE_RELEASE.sha}
                </Typography>
              )}
            </Box>
          </Box>
          <Divider />
          <MenuItem dense onClick={() => { setMenuAnchor(null); navigate(ROUTES.HOME); }}>
            <ListItemIcon><HomeRoundedIcon fontSize="small" /></ListItemIcon> Home
          </MenuItem>
          <MenuItem dense onClick={() => { setMenuAnchor(null); dashCtx?.openCustomize?.(); }}>
            <ListItemIcon><DashboardCustomizeRoundedIcon fontSize="small" /></ListItemIcon> Customize
          </MenuItem>
          <Divider />
          <MenuItem dense onClick={() => { setMenuAnchor(null); handleLogout(); }} sx={{ color: 'error.main' }}>
            <ListItemIcon><LogoutRoundedIcon fontSize="small" sx={{ color: 'error.main' }} /></ListItemIcon> Logout
          </MenuItem>
        </Menu>
      </Toolbar>

      <MobileMenu
        open={mobileOpen}
        onClose={() => setMobileOpen(false)}
        sections={sections}
        pathname={pathname}
        onNavigate={navigate}
        onSearch={() => setSearchOpen(true)}
      />
      <QuickFind open={searchOpen} onClose={() => setSearchOpen(false)} entries={quickFindEntries} onNavigate={navigate} />
    </AppBar>
  );
}

TopNavbar.propTypes = {};
