import { memo, useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { Accordion, AccordionDetails, AccordionSummary, Alert, Box, Button, Checkbox, CircularProgress, Container, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, FormControlLabel, Grid, IconButton, InputAdornment, Paper, Stack, TextField, Tooltip, Typography, Chip } from '@mui/material';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import PhotoCamera from '@mui/icons-material/PhotoCamera';
import ExpandMoreRounded from '@mui/icons-material/ExpandMoreRounded';
import SearchIcon from '@mui/icons-material/Search';
import ClearRounded from '@mui/icons-material/ClearRounded';
import OpenInNewRounded from '@mui/icons-material/OpenInNewRounded';
import ArrowBackRounded from '@mui/icons-material/ArrowBackRounded';
import { Movie, Genre, Edition, SearchResult, UploadedCover, BarcodeScanStatus, CoverUploadStatus } from '../types';
import { API_BASE, emptyMovieForm, pendingCoversStorageKey, prepareMobileImage, readPendingCovers, removePendingCover, persistPendingCover, rotateImage180, coverReference, isSafeUploadPath, resolvePosterUrl, resolveSafeExternalUrl, isValidRetailBarcode, baseCollator } from '../utils/helpers';
import { UploadField, NameOptionField, SuggestionField, GenreSelectField, OptionSelectField, FormTextField, IdentificationTextField, WatchedDateField } from '../components/FormFields';
import { formatLabel, formatOptions, editionTypeOptions, watchedOptions, ageRatingOptions, countryOptions, languageOptions, movieVersionOptions, conditionOptions, regionOptions } from '../utils/constants';

const watchedSelectOptions = watchedOptions.map((option) => ({ id: option, label: option }));

function getStatusSeverity(msg: string): 'error' | 'warning' | 'success' | 'info' {
  const lower = msg.toLowerCase();
  if (lower.endsWith('saved to your collection.')) {
    return 'success';
  }
  if (
    lower.includes('could not')
    || lower.includes('unable')
    || lower.includes('failed')
    || lower.includes('no metadata')
    || lower.includes('no live metadata')
    || lower.includes('wait for')
    || lower.includes('add and save both')
    || lower.includes('before looking up')
  ) {
    return 'error';
  }
  if (
    lower.includes('saved')
    || lower.includes('applied')
    || lower.includes('captured')
    || lower.includes('found')
  ) {
    return 'success';
  }
  return 'info';
}

function editionFormatLabel(formatId?: string | null) {
  return formatLabel(formatId, 'Edition');
}

// ⚡ Bolt: Memoize metadata match cards so typing in AddMovie form fields skips re-rendering up to ~30 search result cards per keystroke
const MetadataResultCard = memo(function MetadataResultCard({
  result,
  resultKey,
  isApplied,
  posterFailed,
  onApply,
  onPosterError,
}: {
  result: SearchResult;
  resultKey: string;
  isApplied: boolean;
  posterFailed: boolean;
  onApply: (result: SearchResult, resultKey: string) => void;
  onPosterError: (resultKey: string) => void;
}) {
  const posterUrl = !posterFailed ? resolvePosterUrl(result.poster_path, 'w185') : '';
  return (
    <Paper
      sx={{
        p: 2,
        borderRadius: 2,
        background: 'rgba(18,28,46,0.9)',
        border: isApplied ? '1px solid #8ab4ff' : '1px solid rgba(255,255,255,0.06)',
      }}
    >
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} justifyContent="space-between" alignItems={{ md: 'center' }}>
        <Stack direction="row" spacing={2} alignItems="flex-start" sx={{ minWidth: 0 }}>
          {posterUrl && (
            <Box
              component="img"
              src={posterUrl}
              alt={`${result.title} poster`}
              loading="lazy"
              decoding="async"
              onError={() => onPosterError(resultKey)}
              sx={{ width: 56, height: 84, objectFit: 'cover', borderRadius: 1.5, flexShrink: 0, bgcolor: 'rgba(255,255,255,0.06)' }}
            />
          )}
          <Box sx={{ minWidth: 0 }}>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <Typography fontWeight={700}>{result.title}</Typography>
              {result.source && <Chip size="small" variant="outlined" label={result.source.toUpperCase()} />}
            </Stack>
            <Typography variant="body2" color="text.secondary">
              {result.original_title || result.originalTitle || 'Original title unavailable'} · {result.release_date || result.releaseDate || 'Release date unavailable'}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              {result.overview || 'No overview available.'}
            </Typography>
          </Box>
        </Stack>
        <Button
          variant={isApplied ? 'contained' : 'outlined'}
          aria-pressed={isApplied}
          aria-label={isApplied ? `Applied metadata for ${result.title}` : `Use metadata for ${result.title}`}
          onClick={() => onApply(result, resultKey)}
          sx={{ alignSelf: { md: 'center' }, flexShrink: 0 }}
        >
          {isApplied ? 'Applied ✓' : 'Use metadata'}
        </Button>
      </Stack>
    </Paper>
  );
});

const PACKAGING_FIELDS = [
  ['steelbook', 'Steelbook'],
  ['slipcover', 'Slipcover'],
  ['digibook', 'Digibook'],
  ['booklet', 'Booklet'],
  ['posterIncluded', 'Poster included'],
] as const;

const EXTERNAL_LINK_FIELDS = [
  ['imdbUrl', 'IMDb link', 'https://www.imdb.com/title/...', 'IMDb'],
  ['tmdbUrl', 'TMDb link', 'https://www.themoviedb.org/movie/...', 'TMDb'],
] as const;

// ⚡ Bolt: Memoize packaging checkboxes and external-links accordion so typing in unrelated
// AddMovie text fields skips re-rendering 5 Checkboxes, an Accordion, 3 TextFields, and 2 URL parses per keystroke.
const PackagingFields = memo(function PackagingFields({
  steelbook,
  slipcover,
  digibook,
  booklet,
  posterIncluded,
  onFieldChange,
}: {
  steelbook: boolean;
  slipcover: boolean;
  digibook: boolean;
  booklet: boolean;
  posterIncluded: boolean;
  onFieldChange: (field: string, value: boolean) => void;
}) {
  const values = { steelbook, slipcover, digibook, booklet, posterIncluded };
  return (
    <>
      <Typography variant="subtitle2" color="text.secondary" sx={{ mb: 0.5 }}>
        Packaging &amp; inclusions
      </Typography>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
        {PACKAGING_FIELDS.map(([field, label]) => (
          <FormControlLabel
            key={field}
            control={
              <Checkbox
                checked={values[field]}
                onChange={(event) => onFieldChange(field, event.target.checked)}
              />
            }
            label={label}
          />
        ))}
      </Stack>
    </>
  );
});

const ExternalLinksAccordion = memo(function ExternalLinksAccordion({
  imdbId,
  imdbUrl,
  tmdbUrl,
  onFieldChange,
}: {
  imdbId: string;
  imdbUrl: string;
  tmdbUrl: string;
  onFieldChange: (field: string, value: string) => void;
}) {
  const values = { imdbId, imdbUrl, tmdbUrl };
  return (
    <Accordion sx={{ width: '100%', background: 'rgba(11,19,33,0.75)' }}>
      <AccordionSummary expandIcon={<ExpandMoreRounded />}>
        <Stack direction="row" alignItems="center" spacing={1.5} flexWrap="wrap" useFlexGap>
          <Box>
            <Typography fontWeight={600}>External IDs and links (optional)</Typography>
            <Typography variant="caption" color="text.secondary">
              Usually filled automatically when you apply a metadata match.
            </Typography>
          </Box>
          {(imdbId || imdbUrl || tmdbUrl) && (
            <Chip size="small" color="primary" variant="outlined" label="Linked" />
          )}
        </Stack>
      </AccordionSummary>
      <AccordionDetails>
        <Grid container spacing={2}>
          <Grid item xs={12} md={4}>
            <TextField fullWidth label="IMDb title ID" placeholder="e.g. tt0133093" value={imdbId} onChange={(event) => onFieldChange('imdbId', event.target.value)} />
          </Grid>
          {EXTERNAL_LINK_FIELDS.map(([field, label, placeholder, provider]) => {
            const safeUrl = resolveSafeExternalUrl(values[field]);
            return (
              <Grid item xs={12} md={4} key={field}>
                <TextField
                  fullWidth
                  label={label}
                  placeholder={placeholder}
                  value={values[field]}
                  onChange={(event) => onFieldChange(field, event.target.value)}
                  InputProps={safeUrl ? {
                    endAdornment: (
                      <InputAdornment position="end">
                        <Tooltip title={`Open ${provider} page in new tab`}>
                          <IconButton component="a" href={safeUrl} target="_blank" rel="noopener noreferrer" aria-label={`Open ${provider} page in new tab`} edge="end" size="small">
                            <OpenInNewRounded fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      </InputAdornment>
                    ),
                  } : undefined}
                />
              </Grid>
            );
          })}
        </Grid>
      </AccordionDetails>
    </Accordion>
  );
});

export function AddMoviePage() {
  const { movieId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const isEditing = Boolean(movieId);
  const wasEditingRef = useRef(isEditing);
  const [form, setForm] = useState(emptyMovieForm);
  const isBarcodeValid = useMemo(() => (form.barcode ? isValidRetailBarcode(form.barcode) : false), [form.barcode]);
  const [frontCover, setFrontCover] = useState<File | null>(null);
  const [backCover, setBackCover] = useState<File | null>(null);
  const [rotatingCovers, setRotatingCovers] = useState<{ front?: boolean; back?: boolean }>({});
  const [uploadedCovers, setUploadedCovers] = useState<{ front?: UploadedCover; back?: UploadedCover }>(() => {
    try {
      const saved = sessionStorage.getItem(pendingCoversStorageKey);
      if (!saved) return {};
      const parsed = JSON.parse(saved) as { front?: UploadedCover; back?: UploadedCover };
      const isValidCover = (cover: UploadedCover | undefined) => (
        Boolean(
          cover
          && typeof cover.filename === 'string'
          && typeof cover.path === 'string'
          && isSafeUploadPath(cover.path)
          && cover.path === `/uploads/${cover.filename}`,
        )
      );
      return {
        ...(isValidCover(parsed.front) ? { front: parsed.front } : {}),
        ...(isValidCover(parsed.back) ? { back: parsed.back } : {}),
      };
    } catch {
      return {};
    }
  });
  const [uploadingCovers, setUploadingCovers] = useState<{ front: boolean; back: boolean }>({ front: false, back: false });
  const [coverUploadStatus, setCoverUploadStatus] = useState<{ front?: CoverUploadStatus; back?: CoverUploadStatus }>({});
  const [lookupStatusMessage, setLookupStatusMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [savedMovieTitle, setSavedMovieTitle] = useState<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [pendingLeaveTarget, setPendingLeaveTarget] = useState<string | null>(null);
  const [isReadingBarcode, setIsReadingBarcode] = useState(false);
  const [barcodeScanStatus, setBarcodeScanStatus] = useState<BarcodeScanStatus | null>(null);
  const [isLookingUpMetadata, setIsLookingUpMetadata] = useState(false);
  const [isLoadingMovie, setIsLoadingMovie] = useState(isEditing);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadMovieToken, setReloadMovieToken] = useState(0);
  const loadRetriedRef = useRef(false);
  const loadRetryButtonRef = useRef<HTMLButtonElement>(null);
  const [isSaving, setIsSaving] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const justResetRef = useRef(false);
  const scanBarcodeInputRef = useRef<HTMLInputElement>(null);
  const scanBarcodeButtonRef = useRef<HTMLButtonElement>(null);
  const chooseBarcodeInputRef = useRef<HTMLInputElement>(null);
  const lookupButtonRef = useRef<HTMLButtonElement>(null);
  const saveButtonRef = useRef<HTMLButtonElement>(null);
  const lookupTriggerRef = useRef<() => void>(() => {});
  const [editingEditionId, setEditingEditionId] = useState<number | null>(null);
  const [movieEditions, setMovieEditions] = useState<Edition[]>([]);
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [genres, setGenres] = useState<Genre[]>([]);
  const [genreError, setGenreError] = useState<string | null>(null);
  const [isLoadingGenres, setIsLoadingGenres] = useState(true);
  const [genreReloadToken, setGenreReloadToken] = useState(0);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [appliedResultKey, setAppliedResultKey] = useState<string | null>(null);
  const [failedPosters, setFailedPosters] = useState<Record<string, boolean>>({});

  // ⚡ Bolt: Extract inline sort into useMemo to prevent unnecessary array allocations and O(N log N) sorting on every render
  const sortedSearchResults = useMemo(
    () => [...searchResults].sort((left, right) => baseCollator.compare(left.title, right.title)),
    [searchResults]
  );

  const step1Ready = Boolean(form.title.trim());
  const step2Ready = Boolean(uploadedCovers.front && uploadedCovers.back);
  const step3Ready = Boolean(form.genreIds.length && form.formatId);
  const hasIntakeContent = Boolean(
    isDirty
    || uploadedCovers.front
    || uploadedCovers.back
    || searchResults.length
    || barcodeScanStatus
    || lookupStatusMessage
    || statusMessage,
  );

  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  useEffect(() => {
    let cancelled = false;
    setIsLoadingGenres(true);
    const loadGenres = async () => {
      try {
        const response = await fetch(`${API_BASE}/genres`);
        const payload = await response.json() as Genre[] | { message?: string };
        if (!response.ok) {
          throw new Error(!Array.isArray(payload) ? payload.message || 'Could not load genres.' : 'Could not load genres.');
        }
        if (!Array.isArray(payload)) throw new Error('The genre list returned an invalid response.');
        if (!cancelled) {
          setGenres(payload);
          setGenreError(null);
        }
      } catch (error) {
        if (!cancelled) setGenreError(error instanceof Error ? error.message : 'Could not load genres.');
      } finally {
        if (!cancelled) setIsLoadingGenres(false);
      }
    };
    void loadGenres();
    return () => {
      cancelled = true;
    };
  }, [genreReloadToken]);

  const handleRetryGenres = useCallback(() => {
    setGenreReloadToken((n) => n + 1);
  }, []);

  useEffect(() => {
    if (isEditing) return;
    if (uploadedCovers.front || uploadedCovers.back) {
      sessionStorage.setItem(pendingCoversStorageKey, JSON.stringify(uploadedCovers));
    } else {
      sessionStorage.removeItem(pendingCoversStorageKey);
    }
  }, [isEditing, uploadedCovers]);

  useEffect(() => {
    if (!movieId) {
      setIsLoadingMovie(false);
      if (wasEditingRef.current) {
        setForm(emptyMovieForm);
        setUploadedCovers({});
        setFrontCover(null);
        setBackCover(null);
        setEditingEditionId(null);
        setMovieEditions([]);
        setLookupStatusMessage(null);
        setStatusMessage(null);
        setIsDirty(false);
      }
      wasEditingRef.current = false;
      return;
    }
    wasEditingRef.current = true;
    let cancelled = false;

    const loadMovieForEdit = async () => {
      setIsLoadingMovie(true);
      try {
        // ⚡ Bolt: Fetch only the target movie by ID instead of downloading the entire catalog
        const response = await fetch(`${API_BASE}/movies/${encodeURIComponent(movieId)}`);
        if (response.status === 404) throw new Error('This movie was not found in the collection.');
        if (!response.ok) throw new Error('Could not load the collection entry for editing.');
        const movie = await response.json() as Movie;
        const requestedEdition = searchParams.get('editionId');
        const requestedEditionId = requestedEdition ? Number(requestedEdition) : null;
        const edition = requestedEditionId
          ? movie.editions?.find((item) => item.id === requestedEditionId)
          : movie.editions?.[0];
        if (requestedEditionId && !edition) throw new Error('The selected edition was not found for this movie.');
        if (!edition) throw new Error('This movie has no physical edition to edit.');
        if (cancelled) return;

        setEditingEditionId(edition.id);
        setMovieEditions(movie.editions || []);
        setForm({
          ...emptyMovieForm,
          title: movie.title || '',
          originalTitle: movie.originalTitle || '',
          alternativeTitle: movie.alternativeTitle || '',
          countryId: movie.countryId || '',
          originalLanguageId: movie.originalLanguageId || '',
          releaseYear: movie.releaseYear ? String(movie.releaseYear) : '',
          releaseDate: movie.releaseDate || '',
          ageRating: movie.ageRating || '',
          synopsis: movie.synopsis || '',
          notes: movie.notes || '',
          favorite: Boolean(movie.favorite),
          watchedStatus: movie.watchedStatus || 'unwatched',
          watchedDate: movie.watchedDate || '',
          genreIds: (movie.genres || []).map((genre) => genre.id),
          formatId: edition.formatId || '',
          editionTypeId: edition.editionTypeId || '',
          movieVersionId: edition.movieVersionId || '',
          distributorId: edition.distributorId || '',
          countryEditionId: edition.countryEditionId || '',
          locationId: edition.locationId || '',
          collectionId: edition.collectionId || '',
          barcode: edition.barcode || '',
          catalogNumber: edition.catalogNumber || '',
          editionYear: edition.editionYear ? String(edition.editionYear) : '',
          condition: edition.condition || '',
          region: edition.region || '',
          purchasePrice: edition.purchasePrice === null || edition.purchasePrice === undefined ? '' : String(edition.purchasePrice),
          estimatedValue: edition.estimatedValue === null || edition.estimatedValue === undefined ? '' : String(edition.estimatedValue),
          editionNotes: edition.notes || '',
          imdbId: movie.imdbId || '',
          tmdbId: movie.tmdbId || '',
          imdbUrl: movie.imdbUrl || '',
          tmdbUrl: movie.tmdbUrl || '',
          posterPath: movie.posterPath || '',
          discCount: edition.discCount ? String(edition.discCount) : '',
          steelbook: Boolean(edition.steelbook),
          slipcover: Boolean(edition.slipcover),
          digibook: Boolean(edition.digibook),
          booklet: Boolean(edition.booklet),
          posterIncluded: Boolean(edition.posterIncluded),
        });
        const frontCover = edition.frontCoverPath ? coverReference(edition.frontCoverPath) : undefined;
        const backCover = edition.backCoverPath ? coverReference(edition.backCoverPath) : undefined;
        setUploadedCovers({
          ...(frontCover ? { front: frontCover } : {}),
          ...(backCover ? { back: backCover } : {}),
        });
        setIsDirty(false);
        setLookupStatusMessage(null);
        setStatusMessage(null);
      } catch (error) {
        if (!cancelled) {
          setLoadError(error instanceof Error ? error.message : 'Could not load this movie for editing.');
        }
      } finally {
        if (!cancelled) setIsLoadingMovie(false);
      }
    };

    setLoadError(null);
    void loadMovieForEdit();
    return () => {
      cancelled = true;
    };
  }, [isEditing, movieId, searchParams, reloadMovieToken]);

  useEffect(() => {
    if (!loadRetriedRef.current || isLoadingMovie) return;
    loadRetriedRef.current = false;
    if (loadError) {
      loadRetryButtonRef.current?.focus();
    } else {
      document.getElementById('main-content')?.focus({ preventScroll: true });
    }
  }, [isLoadingMovie, loadError]);

  const updateForm = useCallback((field: string, value: string | boolean | string[]) => {
    setForm((current) => {
      if (current[field as keyof typeof current] === value) return current;
      setIsDirty(true);
      return { ...current, [field]: value };
    });
  }, []);

  const requestNavigation = useCallback((target: string) => {
    if (isDirty) {
      setPendingLeaveTarget(target);
      return;
    }
    navigate(target);
  }, [isDirty, navigate]);

  const handleCoverSelected = useCallback(async (slot: 'front' | 'back', file: File | null) => {
    if (!file) {
      return;
    }

    if (slot === 'front') {
      setFrontCover(file);
    } else {
      setBackCover(file);
    }
    setUploadingCovers((current) => ({ ...current, [slot]: true }));
    setCoverUploadStatus((current) => ({
      ...current,
      [slot]: {
        severity: 'info',
        message: `Preparing ${file.name || 'camera image'} · ${(file.size / (1024 * 1024)).toFixed(1)} MB for upload. Your last saved cover remains available until this one succeeds.`,
      },
    }));
    setStatusMessage(`Preparing and saving the ${slot} cover photo...`);
    setSavedMovieTitle(null);

    try {
      await persistPendingCover(slot, file);
      const preparedImage = await prepareMobileImage(file, 'cover');
      if (slot === 'front') {
        setFrontCover(preparedImage);
      } else {
        setBackCover(preparedImage);
      }

      const data = new FormData();
      data.append('slot', slot);
      data.append('image', preparedImage);

      const response = await fetch(`${API_BASE}/upload-cover`, {
        method: 'POST',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        body: data,
      });
      const responseText = await response.text();
      let result: {
        success?: boolean;
        message?: string;
        file?: { slot?: string; filename?: string; path?: string };
      };
      try {
        result = JSON.parse(responseText) as typeof result;
      } catch {
        const diagnostic = responseText
          .replace(/<script[\s\S]*?<\/script>/gi, ' ')
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<[^>]*>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 160);
        throw new Error(`${slot === 'front' ? 'Front' : 'Back'} cover upload returned HTTP ${response.status}, not JSON. ${diagnostic || 'The server returned an empty response.'}`);
      }
      const uploadedFile = result.file;

      if (
        !response.ok
        || !result.success
        || uploadedFile?.slot !== slot
        || typeof uploadedFile.filename !== 'string'
        || typeof uploadedFile.path !== 'string'
        || !isSafeUploadPath(uploadedFile.path)
        || uploadedFile.path !== `/uploads/${uploadedFile.filename}`
      ) {
        throw new Error(result.message || `Could not upload the ${slot} cover.`);
      }

      const savedCover = { filename: uploadedFile.filename, path: uploadedFile.path };
      try {
        const existing = JSON.parse(sessionStorage.getItem(pendingCoversStorageKey) || '{}') as { front?: UploadedCover; back?: UploadedCover };
        sessionStorage.setItem(pendingCoversStorageKey, JSON.stringify({ ...existing, [slot]: savedCover }));
      } catch {
        setCoverUploadStatus((current) => ({
          ...current,
          [slot]: {
            severity: 'warning',
            message: 'Photo is saved on the server, but this browser could not retain its draft after a page reload. Keep this page open until you save the movie.',
          },
        }));
      }

      setUploadedCovers((current) => ({
        ...current,
        [slot]: savedCover,
      }));
      setIsDirty(true);
      try {
        await removePendingCover(slot);
      } catch (error) {
        console.error(`Could not clear the completed ${slot} cover draft`, error);
      }
      setCoverUploadStatus((current) => ({
        ...current,
        [slot]: {
          severity: 'success',
          message: `${slot === 'front' ? 'Front' : 'Back'} cover photo saved and verified.`,
        },
      }));
      setStatusMessage(`${slot === 'front' ? 'Front' : 'Back'} cover photo saved and verified.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : `Could not prepare or upload the ${slot} cover.`;
      setCoverUploadStatus((current) => ({
        ...current,
        [slot]: { severity: 'error', message },
      }));
      setStatusMessage(message);
    } finally {
      setUploadingCovers((current) => ({ ...current, [slot]: false }));
    }
  }, []);

  const handleFrontCoverChange = useCallback((file: File | null) => {
    void handleCoverSelected('front', file);
  }, [handleCoverSelected]);

  const handleBackCoverChange = useCallback((file: File | null) => {
    void handleCoverSelected('back', file);
  }, [handleCoverSelected]);

  const handleFrontCoverRetry = useCallback(() => {
    void handleCoverSelected('front', frontCover);
  }, [handleCoverSelected, frontCover]);

  const handleBackCoverRetry = useCallback(() => {
    void handleCoverSelected('back', backCover);
  }, [handleCoverSelected, backCover]);

  const handleRotateCover = useCallback(async (slot: 'front' | 'back') => {
    const cover = uploadedCovers[slot];
    if (!cover || !isSafeUploadPath(cover.path)) return;

    setRotatingCovers((current) => ({ ...current, [slot]: true }));
    try {
      const imageResponse = await fetch(`${API_BASE.replace(/\/api$/, '')}${cover.path}`, { cache: 'no-store' });
      if (!imageResponse.ok || !imageResponse.headers.get('content-type')?.startsWith('image/')) {
        throw new Error(`Could not load the saved ${slot} cover to rotate it.`);
      }
      const rotatedImage = await rotateImage180(await imageResponse.blob(), `${slot}-cover.jpg`);
      await handleCoverSelected(slot, rotatedImage);
    } catch (error) {
      const message = error instanceof Error ? error.message : `Could not rotate the ${slot} cover.`;
      setCoverUploadStatus((current) => ({
        ...current,
        [slot]: { severity: 'error', message },
      }));
      setStatusMessage(message);
    } finally {
      setRotatingCovers((current) => ({ ...current, [slot]: false }));
    }
  }, [handleCoverSelected, uploadedCovers]);

  const handleFrontCoverRotate = useCallback(() => {
    void handleRotateCover('front');
  }, [handleRotateCover]);

  const handleBackCoverRotate = useCallback(() => {
    void handleRotateCover('back');
  }, [handleRotateCover]);

  useEffect(() => {
    if (isEditing) return;
    let cancelled = false;
    void readPendingCovers()
      .then(async ([front, back]) => {
        if (cancelled) return;
        if (front) await handleCoverSelected('front', front);
        if (cancelled) return;
        if (back) await handleCoverSelected('back', back);
      })
      .catch((error) => {
        if (!cancelled) {
          const message = error instanceof Error ? error.message : 'Could not restore a pending camera photo.';
          setStatusMessage(`A captured cover could not be restored after returning from the camera: ${message}`);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isEditing]);

  const handleBarcodeImage = async (file: File | null) => {
    if (!file) {
      return;
    }

    setIsReadingBarcode(true);
    setBarcodeScanStatus({
      severity: 'info',
      message: `Photo received (${file.name}, ${(file.size / (1024 * 1024)).toFixed(1)} MB). Preparing and reading barcode...`,
    });

    try {
      const preparedImage = await prepareMobileImage(file, 'barcode');
      const data = new FormData();
      data.append('image', preparedImage);
      const response = await fetch(`${API_BASE}/barcode/read`, {
        method: 'POST',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        body: data,
      });
      const responseText = await response.text();
      let result: {
        success?: boolean;
        found?: boolean;
        barcode?: string;
        format?: string | null;
        source?: string | null;
        validated?: boolean;
        message?: string;
      };
      try {
        result = JSON.parse(responseText) as typeof result;
      } catch {
        const responseHint = responseText
          .replace(/<script[\s\S]*?<\/script>/gi, ' ')
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<[^>]*>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 180);
        const contentType = response.headers.get('content-type') || 'unknown content type';
        throw new Error(
          `Barcode service returned HTTP ${response.status} (${contentType}) instead of JSON. ${responseHint || 'The server returned an empty response.'} Check that the app server is running, then retry or choose the photo from your gallery.`,
        );
      }

      if (!response.ok || !result.success) {
        throw new Error(result.message || `Barcode reading failed (HTTP ${response.status}).`);
      }
      if (!result.found || !result.barcode) {
        const message = result.message || 'No barcode was found.';
        setBarcodeScanStatus({
          severity: 'warning',
          message: `${message} Fill the frame with the barcode, avoid glare, and try again—or choose a photo or enter the digits manually.`,
        });
        return;
      }

      updateForm('barcode', result.barcode);
      setBarcodeScanStatus({
        severity: 'success',
        message: `Barcode captured: ${result.barcode}${result.validated ? ' (checksum valid)' : ' (please verify the digits)'} · ${result.source || result.format || 'image scan'}.`,
      });
      await handleLookupMetadata(result.barcode);
    } catch (error) {
      setBarcodeScanStatus({
        severity: 'error',
        message: error instanceof Error ? error.message : 'Barcode reading failed. Choose another image or enter the digits manually.',
      });
    } finally {
      setIsReadingBarcode(false);
    }
  };

  const handleLookupMetadata = async (barcodeReference?: string) => {
    const barcode = (barcodeReference ?? form.barcode).trim();
    const lookupQueries = Array.from(new Set([
      form.title.trim(),
      form.originalTitle.trim(),
    ].filter(Boolean)));

    if (!lookupQueries.length && !barcode) {
      setLookupStatusMessage('Enter a movie title or barcode before looking up metadata.');
      return;
    }

    setIsLookingUpMetadata(true);
    setAppliedResultKey(null);
    setFailedPosters({});
    setLookupStatusMessage(barcode ? 'Looking up this barcode in the catalog and live product metadata...' : 'Searching live TMDb and IMDb-linked metadata...');

    try {
      if (barcode) {
        const response = await fetch(`${API_BASE}/metadata/barcode?barcode=${encodeURIComponent(barcode)}`);
        const payload = await response.json() as {
          results?: SearchResult[];
          message?: string;
          source?: string;
        };
        if (!response.ok) {
          throw new Error(payload.message || `Barcode metadata lookup failed (HTTP ${response.status}).`);
        }
        if (payload.results?.length) {
          setSearchResults(payload.results);
          setLookupStatusMessage(`${payload.message || `Barcode match found via ${payload.source || 'metadata lookup'}.`} Review a match before applying it.`);
          return;
        }
        if (!lookupQueries.length) {
          setSearchResults([]);
          setLookupStatusMessage(payload.message || `No metadata match was found for barcode ${barcode}. Enter a movie title to search TMDb and IMDb.`);
          return;
        }
      }

      for (const query of lookupQueries) {
        const response = await fetch(`${API_BASE}/search?query=${encodeURIComponent(query)}`);
        const payload = (await response.json()) as { results?: SearchResult[]; message?: string };
        if (!response.ok) {
          throw new Error(payload.message || `Metadata lookup failed (HTTP ${response.status}).`);
        }
        if (payload.results?.length) {
          setSearchResults(payload.results);
          setLookupStatusMessage(`Live metadata matches found for “${query}”. Review a match before applying it.`);
          return;
        }
      }

      setSearchResults([]);
      setLookupStatusMessage('No live metadata matches were found. Check the barcode or title and try again, or enter the details manually.');
    } catch (error) {
      setSearchResults([]);
      setLookupStatusMessage(error instanceof Error ? error.message : 'Metadata lookup failed.');
    } finally {
      setIsLookingUpMetadata(false);
    }
  };

  const applyMetadata = useCallback((result: SearchResult, resultKey?: string) => {
    const year = result.release_date || result.releaseDate || '';
    const parsedYear = year ? String(year).slice(0, 4) : '';
    const safeImdbId = result.imdb_id && /^tt\d{1,12}$/i.test(result.imdb_id) ? result.imdb_id : null;
    const safeTmdbNumericId = result.id && /^\d+$/.test(String(result.id)) ? String(result.id) : null;

    setForm((current) => ({
      ...current,
      title: result.title || current.title,
      originalTitle: result.original_title || result.originalTitle || current.originalTitle,
      releaseYear: parsedYear || current.releaseYear,
      releaseDate: year || current.releaseDate,
      synopsis: result.overview || current.synopsis,
      imdbId: safeImdbId || current.imdbId,
      tmdbId: result.tmdbId || safeTmdbNumericId || current.tmdbId,
      imdbUrl: safeImdbId ? `https://www.imdb.com/title/${safeImdbId}/` : current.imdbUrl,
      tmdbUrl: result.tmdbUrl || (safeTmdbNumericId ? `https://www.themoviedb.org/movie/${safeTmdbNumericId}` : current.tmdbUrl),
      posterPath: resolvePosterUrl(result.poster_path, 'w500') || current.posterPath,
    }));

    setAppliedResultKey(resultKey || null);
    setIsDirty(true);
    setLookupStatusMessage(`Metadata from ${result.source || 'source'} applied to the entry.`);
  }, []);

  const handlePosterError = useCallback((resultKey: string) => {
    setFailedPosters((prev) => (prev[resultKey] ? prev : { ...prev, [resultKey]: true }));
  }, []);

  // ⚡ Bolt: Keep Enter-to-lookup callback identity stable across keystrokes for memoized IdentificationTextField
  lookupTriggerRef.current = () => {
    if (!isLookingUpMetadata && !isReadingBarcode) {
      void handleLookupMetadata();
    }
  };

  const triggerLookupFromField = useCallback(() => {
    lookupTriggerRef.current();
  }, []);
  const resetIntake = () => {
    setForm(emptyMovieForm);
    setUploadedCovers({});
    setFrontCover(null);
    setBackCover(null);
    setCoverUploadStatus({});
    setBarcodeScanStatus(null);
    setSearchResults([]);
    setAppliedResultKey(null);
    setLookupStatusMessage(null);
    setStatusMessage(null);
    setSavedMovieTitle(null);
    setIsDirty(false);
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSavedMovieTitle(null);

    if (
      (frontCover && !uploadedCovers.front)
      || (backCover && !uploadedCovers.back)
      || uploadingCovers.front
      || uploadingCovers.back
      || rotatingCovers.front
      || rotatingCovers.back
    ) {
      setStatusMessage('Wait for the selected cover images to finish uploading or rotating before saving.');
      return;
    }
    if (!isEditing && (!uploadedCovers.front || !uploadedCovers.back)) {
      setStatusMessage('Add and save both the front and back cover photos before saving this movie.');
      return;
    }

    const body = {
      ...(isEditing && editingEditionId ? { editionId: editingEditionId } : {}),
      ...form,
      releaseYear: Number(form.releaseYear) || null,
      editionYear: Number(form.editionYear) || null,
      purchasePrice: form.purchasePrice ? Number(form.purchasePrice) : null,
      estimatedValue: form.estimatedValue ? Number(form.estimatedValue) : null,
      favorite: Boolean(form.favorite),
      genreIds: form.genreIds,
      steelbook: Boolean(form.steelbook),
      slipcover: Boolean(form.slipcover),
      digibook: Boolean(form.digibook),
      booklet: Boolean(form.booklet),
      posterIncluded: Boolean(form.posterIncluded),
      ...(uploadedCovers.front ? { frontCoverPath: uploadedCovers.front.path } : {}),
      ...(uploadedCovers.back ? { backCoverPath: uploadedCovers.back.path } : {}),
    };

    setIsSaving(true);
    try {
      const response = await fetch(isEditing && movieId ? `${API_BASE}/movies/${encodeURIComponent(movieId)}` : `${API_BASE}/ingest`, {
        method: isEditing ? 'PUT' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify(body),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.message || (isEditing ? 'Unable to save changes.' : 'Unable to save the movie.'));
      }
      if (isEditing) {
        const savedTitle = form.title.trim();
        setIsDirty(false);
        navigate('/collection', {
          state: {
            savedMessage: savedTitle
              ? `Changes to “${savedTitle}” were saved.`
              : 'Changes were saved to your collection.',
          },
        });
        return;
      }
      const savedTitle = form.title.trim();
      setSavedMovieTitle(savedTitle || 'Movie');
      setStatusMessage(
        savedTitle
          ? `“${savedTitle}” and its edition were saved to your collection.`
          : 'Movie and edition saved to your collection.',
      );
      setLookupStatusMessage(null);
      setIsDirty(false);
      setForm(emptyMovieForm);
      setUploadedCovers({});
      setCoverUploadStatus({});
      setBarcodeScanStatus(null);
      setAppliedResultKey('');
      setSearchResults([]);
      setFrontCover(null);
      setBackCover(null);
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : 'Unable to save this entry.');
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoadingMovie) {
    return (
      <Container maxWidth="md" sx={{ py: 8 }}>
        <Stack alignItems="center" spacing={2} role="status" aria-live="polite">
          <CircularProgress />
          <Typography color="text.secondary">Loading movie and edition details…</Typography>
        </Stack>
      </Container>
    );
  }

  return (
    <Container maxWidth="lg" sx={{ py: 4 }}>
      <Paper sx={{ p: { xs: 1.75, sm: 3 }, borderRadius: 3, background: 'rgba(18,28,46,0.9)' }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'flex-start', sm: 'center' }} spacing={1.5} sx={{ mb: 2 }}>
          <Stack direction="row" alignItems="center" spacing={1.5} flexWrap="wrap" useFlexGap>
            <Typography variant="h4" component="h1" sx={{ fontWeight: 800 }}>
              {isEditing ? `Edit ${form.title || 'movie'}` : 'Capture and catalog a physical movie'}
            </Typography>
            {isDirty && !loadError && (
              <Chip size="small" color="warning" variant="outlined" label="Unsaved changes" />
            )}
          </Stack>
          {isEditing && !loadError && (
            <Button
              variant="outlined"
              size="small"
              startIcon={<ArrowBackRounded />}
              onClick={() => requestNavigation('/collection')}
              sx={{ flexShrink: 0 }}
            >
              Back to collection
            </Button>
          )}
        </Stack>
        <Alert severity="info" sx={{ mb: 3 }}>
          {isEditing
            ? 'Update the movie and selected physical edition. Existing cover photos are kept unless you replace them.'
            : 'Identify the movie with its barcode or title, review live metadata, then add its cover photos and edition details before saving.'}
        </Alert>

        {isEditing && movieEditions.length > 1 && (
          <Paper sx={{ p: 2, mb: 3, borderRadius: 2, background: 'rgba(11,19,33,0.9)' }}>
            <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1 }}>
              Editions for this movie ({movieEditions.length})
            </Typography>
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
              {movieEditions.map((ed) => {
                const isCurrent = ed.id === editingEditionId;
                const label = `${editionFormatLabel(ed.formatId)}${ed.editionYear ? ` · ${ed.editionYear}` : ''}${ed.barcode ? ` · ${ed.barcode}` : ''}`;
                return (
                  <Chip
                    key={ed.id}
                    label={label}
                    clickable={!isCurrent}
                    color={isCurrent ? 'primary' : 'default'}
                    variant={isCurrent ? 'filled' : 'outlined'}
                    aria-current={isCurrent ? 'true' : undefined}
                    onClick={isCurrent ? undefined : () => requestNavigation(`/edit-movie/${movieId}?editionId=${ed.id}`)}
                  />
                );
              })}
            </Stack>
          </Paper>
        )}

        {isEditing && loadError ? (
          <Alert
            severity="error"
            role="alert"
            sx={{ mb: 3 }}
            action={
              <Stack direction="row" spacing={1}>
                <Button
                  ref={loadRetryButtonRef}
                  color="inherit"
                  size="small"
                  disabled={isLoadingMovie}
                  onClick={() => {
                    loadRetriedRef.current = true;
                    setReloadMovieToken((n) => n + 1);
                  }}
                >
                  {isLoadingMovie ? 'Retrying...' : 'Retry'}
                </Button>
                <Button color="inherit" size="small" onClick={() => navigate('/collection')}>
                  Back to collection
                </Button>
              </Stack>
            }
          >
            {loadError}
          </Alert>
        ) : (
        <Box component="form" ref={formRef} onSubmit={handleSubmit}>
          <Paper sx={{ p: 2.5, mb: 3, borderRadius: 2, background: 'rgba(11,19,33,0.9)' }}>
            <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ mb: 0.5 }}>
              <Typography variant="h6" component="h2" sx={{ fontWeight: 700 }}>1. Identify the movie</Typography>
              {step1Ready && <Chip size="small" color="success" variant="outlined" label="Ready ✓" />}
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Scan the package barcode or search by title. Review a matching catalog/API result before adding photos.
            </Typography>
            <Grid container spacing={2} alignItems="center">
              <Grid item xs={12} md={6}>
                <IdentificationTextField
                  label="Movie title"
                  field="title"
                  clearLabel="Clear movie title"
                  required
                  value={form.title}
                  onFieldChange={updateForm}
                  onLookupSubmit={triggerLookupFromField}
                />
              </Grid>
              <Grid item xs={12} md={6}>
                <IdentificationTextField
                  label="Original title"
                  field="originalTitle"
                  clearLabel="Clear original title"
                  value={form.originalTitle}
                  onFieldChange={updateForm}
                  onLookupSubmit={triggerLookupFromField}
                />
              </Grid>
              <Grid item xs={12} md={5}>
                <IdentificationTextField
                  label="Barcode"
                  field="barcode"
                  clearLabel="Clear barcode"
                  inputMode="numeric"
                  value={form.barcode}
                  helperTextColor={form.barcode ? (isBarcodeValid ? 'success.main' : 'warning.main') : undefined}
                  helperText={form.barcode ? (isBarcodeValid ? 'Retail barcode check digit is valid.' : 'Check the digits; checksum validation does not recognize this as a standard retail code.') : 'Scan the barcode on the packaging or enter it manually.'}
                  onFieldChange={updateForm}
                  onLookupSubmit={triggerLookupFromField}
                />
              </Grid>
              <Grid item xs={12} md={7}>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                  <Button
                    ref={scanBarcodeButtonRef}
                    type="button"
                    variant="outlined"
                    disabled={isReadingBarcode}
                    startIcon={isReadingBarcode ? <CircularProgress size={18} /> : <PhotoCamera />}
                    onClick={() => scanBarcodeInputRef.current?.click()}
                    sx={{ flex: 1 }}
                  >
                    {isReadingBarcode ? 'Reading barcode...' : 'Scan barcode'}
                  </Button>
                  <input
                    ref={scanBarcodeInputRef}
                    hidden
                    aria-hidden="true"
                    tabIndex={-1}
                    disabled={isReadingBarcode}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0] || null;
                      event.currentTarget.value = '';
                      void handleBarcodeImage(file);
                    }}
                  />
                  <Button
                    type="button"
                    variant="text"
                    disabled={isReadingBarcode}
                    onClick={() => chooseBarcodeInputRef.current?.click()}
                    sx={{ flex: 1 }}
                  >
                    Choose barcode photo
                  </Button>
                  <input
                    ref={chooseBarcodeInputRef}
                    hidden
                    aria-hidden="true"
                    tabIndex={-1}
                    disabled={isReadingBarcode}
                    type="file"
                    accept="image/*"
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0] || null;
                      event.currentTarget.value = '';
                      void handleBarcodeImage(file);
                    }}
                  />
                  <Button
                    ref={lookupButtonRef}
                    variant="contained"
                    onClick={() => void handleLookupMetadata()}
                    disabled={isLookingUpMetadata || isReadingBarcode}
                    startIcon={isLookingUpMetadata ? <CircularProgress size={18} /> : <SearchIcon />}
                    sx={{ flex: 1 }}
                  >
                    {isLookingUpMetadata ? 'Searching...' : 'Look up metadata'}
                  </Button>
                </Stack>
              </Grid>
            </Grid>
            {barcodeScanStatus && (
              <Alert
                role={barcodeScanStatus.severity === 'error' ? 'alert' : 'status'}
                aria-live={barcodeScanStatus.severity === 'error' ? 'assertive' : 'polite'}
                severity={barcodeScanStatus.severity}
                onClose={() => {
                  setBarcodeScanStatus(null);
                  scanBarcodeButtonRef.current?.focus();
                }}
                sx={{ mt: 2 }}
              >
                {barcodeScanStatus.message}
              </Alert>
            )}
            {lookupStatusMessage && (
              <Alert
                role={getStatusSeverity(lookupStatusMessage) === 'error' ? 'alert' : 'status'}
                aria-live={getStatusSeverity(lookupStatusMessage) === 'error' ? 'assertive' : 'polite'}
                severity={getStatusSeverity(lookupStatusMessage)}
                onClose={() => {
                  setLookupStatusMessage(null);
                  lookupButtonRef.current?.focus();
                }}
                sx={{ mt: 2 }}
              >
                {lookupStatusMessage}
              </Alert>
            )}
            {searchResults.length > 0 && (
              <Stack spacing={2} sx={{ mt: 2 }}>
                <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} flexWrap="wrap" useFlexGap>
                  <Typography variant="subtitle1" component="h3" fontWeight={700}>
                    Review metadata matches ({sortedSearchResults.length})
                  </Typography>
                  <Button
                    size="small"
                    startIcon={<ClearRounded fontSize="small" />}
                    aria-label="Clear metadata search results"
                    onClick={() => {
                      setSearchResults([]);
                      setAppliedResultKey(null);
                      lookupButtonRef.current?.focus();
                    }}
                  >
                    Clear results
                  </Button>
                </Stack>
                {sortedSearchResults.map((result, index) => {
                  const resultKey = `${result.source || 'meta'}-${result.id || result.imdb_id || result.title}-${index}`;
                  return (
                    <MetadataResultCard
                      key={resultKey}
                      result={result}
                      resultKey={resultKey}
                      isApplied={appliedResultKey === resultKey}
                      posterFailed={Boolean(failedPosters[resultKey])}
                      onApply={applyMetadata}
                      onPosterError={handlePosterError}
                    />
                  );
                })}
              </Stack>
            )}
          </Paper>

          <Paper sx={{ p: 2.5, mb: 3, borderRadius: 2, background: 'rgba(11,19,33,0.9)' }}>
            <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ mb: 0.5 }}>
              <Typography variant="h6" component="h2" sx={{ fontWeight: 700 }}>2. Add cover photos</Typography>
              {step2Ready && <Chip size="small" color="success" variant="outlined" label="Ready ✓" />}
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              After identifying the movie, capture or choose its front and back cover. {!isEditing && 'Both covers are required for new entries. '}Photos are saved with the edition; no text is extracted from them.
            </Typography>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
              <UploadField
                label={isEditing ? 'Front cover' : 'Front cover (Required)'}
                value={frontCover}
                uploading={uploadingCovers.front}
                uploaded={Boolean(uploadedCovers.front)}
                uploadedPath={uploadedCovers.front?.path}
                uploadStatus={coverUploadStatus.front}
                rotating={Boolean(rotatingCovers.front)}
                onChange={handleFrontCoverChange}
                onRetry={handleFrontCoverRetry}
                onRotate={handleFrontCoverRotate}
              />
              <UploadField
                label={isEditing ? 'Back cover' : 'Back cover (Required)'}
                value={backCover}
                uploading={uploadingCovers.back}
                uploaded={Boolean(uploadedCovers.back)}
                uploadedPath={uploadedCovers.back?.path}
                uploadStatus={coverUploadStatus.back}
                rotating={Boolean(rotatingCovers.back)}
                onChange={handleBackCoverChange}
                onRetry={handleBackCoverRetry}
                onRotate={handleBackCoverRotate}
              />
            </Stack>
          </Paper>
          <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ mb: 2 }}>
            <Typography variant="h6" component="h2" sx={{ fontWeight: 700 }}>3. Confirm edition details and save</Typography>
            {step3Ready && <Chip size="small" color="success" variant="outlined" label="Ready ✓" />}
          </Stack>
          <Grid container spacing={2}>
            <Grid item xs={12}>
              <Typography variant="subtitle1" component="h3" fontWeight={700}>Movie details</Typography>
            </Grid>
            <Grid item xs={12} md={6}>
              <GenreSelectField
                genres={genres}
                selectedGenreIds={form.genreIds}
                genreError={genreError}
                isLoadingGenres={isLoadingGenres}
                onRetry={handleRetryGenres}
                onFieldChange={updateForm}
              />
            </Grid>
            <Grid item xs={12} md={4}>
              <FormTextField label="Alternative title" field="alternativeTitle" value={form.alternativeTitle} onFieldChange={updateForm} />
            </Grid>
            <Grid item xs={12} md={3}>
              <NameOptionField
                label="Movie country"
                field="countryId"
                value={form.countryId}
                options={countryOptions}
                helperText="Search by country name, or type a country."
                onFieldChange={updateForm}
              />
            </Grid>
            <Grid item xs={12} md={3}>
              <NameOptionField
                label="Original language"
                field="originalLanguageId"
                value={form.originalLanguageId}
                options={languageOptions}
                helperText="Search by language name, or type a language."
                onFieldChange={updateForm}
              />
            </Grid>
            <Grid item xs={12} md={4}>
              <FormTextField label="Release year" field="releaseYear" type="number" value={form.releaseYear} onFieldChange={updateForm} />
            </Grid>
            <Grid item xs={12} md={4}>
              <FormTextField label="Release date" field="releaseDate" type="date" shrinkLabel value={form.releaseDate} onFieldChange={updateForm} />
            </Grid>
            <Grid item xs={12} md={3}>
              <SuggestionField label="Age rating" field="ageRating" value={form.ageRating} options={ageRatingOptions} onFieldChange={updateForm} />
            </Grid>
            <Grid item xs={12} md={3}>
              <FormControlLabel
                control={<Checkbox checked={form.favorite} onChange={(event) => updateForm('favorite', event.target.checked)} />}
                label="Favorite"
              />
            </Grid>
            <Grid item xs={12}>
              <FormTextField multiline minRows={3} label="Synopsis" field="synopsis" value={form.synopsis} onFieldChange={updateForm} />
            </Grid>
            <Grid item xs={12}>
              <FormTextField multiline minRows={2} label="Movie notes" field="notes" value={form.notes} onFieldChange={updateForm} />
            </Grid>
            <Grid item xs={12}>
              <Typography variant="subtitle1" component="h3" fontWeight={700} sx={{ mt: 1 }}>Physical edition</Typography>
            </Grid>
            <Grid item xs={12} md={3}>
              <FormTextField label="Edition year" field="editionYear" type="number" value={form.editionYear} onFieldChange={updateForm} />
            </Grid>
            <Grid item xs={12} md={3}>
              <FormTextField label="Catalog number" field="catalogNumber" value={form.catalogNumber} onFieldChange={updateForm} />
            </Grid>
            <Grid item xs={12} md={3}>
              <FormTextField label="Disc count" field="discCount" type="number" value={form.discCount} onFieldChange={updateForm} />
            </Grid>
            <Grid item xs={12} md={4}>
              <OptionSelectField
                labelId="add-movie-format-label"
                selectId="add-movie-format-select"
                label="Format"
                field="formatId"
                value={form.formatId}
                options={formatOptions}
                onFieldChange={updateForm}
              />
            </Grid>
            <Grid item xs={12} md={4}>
              <OptionSelectField
                labelId="add-movie-edition-type-label"
                selectId="add-movie-edition-type-select"
                label="Edition type"
                field="editionTypeId"
                value={form.editionTypeId}
                options={editionTypeOptions}
                onFieldChange={updateForm}
              />
            </Grid>
            <Grid item xs={12} md={4}>
              <OptionSelectField
                labelId="add-movie-watched-label"
                selectId="add-movie-watched-select"
                label="Watched status"
                field="watchedStatus"
                value={form.watchedStatus}
                options={watchedSelectOptions}
                onFieldChange={updateForm}
              />
            </Grid>
            <Grid item xs={12} md={4}>
              <SuggestionField label="Condition" field="condition" value={form.condition} options={conditionOptions} onFieldChange={updateForm} />
            </Grid>
            <Grid item xs={12} md={3}>
              <NameOptionField
                label="Edition country"
                field="countryEditionId"
                value={form.countryEditionId}
                options={countryOptions}
                helperText="Country where this edition was released."
                onFieldChange={updateForm}
              />
            </Grid>
            <Grid item xs={12} md={3}>
              <FormTextField label="Distributor" field="distributorId" placeholder="e.g. Warner Bros." value={form.distributorId} onFieldChange={updateForm} />
            </Grid>
            <Grid item xs={12} md={3}>
              <SuggestionField label="Movie version" field="movieVersionId" value={form.movieVersionId} options={movieVersionOptions} onFieldChange={updateForm} />
            </Grid>
            <Grid item xs={12} md={3}>
              <FormTextField label="Collection name" field="collectionId" placeholder="e.g. Sci-fi shelf" value={form.collectionId} onFieldChange={updateForm} />
            </Grid>
            <Grid item xs={12} md={3}>
              <FormTextField label="Storage location" field="locationId" placeholder="e.g. Living room · Shelf 2" value={form.locationId} onFieldChange={updateForm} />
            </Grid>
            <Grid item xs={12} md={4}>
              <SuggestionField label="DVD / Blu-ray region" field="region" value={form.region} options={regionOptions} onFieldChange={updateForm} />
            </Grid>
            <Grid item xs={12} md={4}>
              <FormTextField label="Purchase price" field="purchasePrice" type="number" startAdornmentText="€" value={form.purchasePrice} onFieldChange={updateForm} />
            </Grid>
            <Grid item xs={12} md={4}>
              <FormTextField label="Estimated value" field="estimatedValue" type="number" startAdornmentText="€" value={form.estimatedValue} onFieldChange={updateForm} />
            </Grid>
            <Grid item xs={12}>
              <PackagingFields
                steelbook={Boolean(form.steelbook)}
                slipcover={Boolean(form.slipcover)}
                digibook={Boolean(form.digibook)}
                booklet={Boolean(form.booklet)}
                posterIncluded={Boolean(form.posterIncluded)}
                onFieldChange={updateForm}
              />
            </Grid>
            <Grid item xs={12}>
              <ExternalLinksAccordion
                imdbId={form.imdbId}
                imdbUrl={form.imdbUrl}
                tmdbUrl={form.tmdbUrl}
                onFieldChange={updateForm}
              />
            </Grid>
            <Grid item xs={12}>
              <FormTextField multiline minRows={2} label="Edition notes" field="editionNotes" value={form.editionNotes} onFieldChange={updateForm} />
            </Grid>
            <Grid item xs={12} md={4}>
              <WatchedDateField value={form.watchedDate} onFieldChange={updateForm} />
            </Grid>
          </Grid>

          {statusMessage && (() => {
            const severity = getStatusSeverity(statusMessage);
            const showViewCollection = severity === 'success' && Boolean(savedMovieTitle);
            const clearStatus = () => {
              setStatusMessage(null);
              setSavedMovieTitle(null);
              if (saveButtonRef.current && !saveButtonRef.current.disabled) {
                saveButtonRef.current.focus();
              } else {
                formRef.current?.querySelector<HTMLInputElement>('input[required]')?.focus();
              }
            };
            return (
              <Alert
                role={severity === 'error' ? 'alert' : 'status'}
                aria-live={severity === 'error' ? 'assertive' : 'polite'}
                severity={severity}
                onClose={clearStatus}
                action={showViewCollection ? (
                  <Stack direction="row" spacing={0.5} alignItems="center">
                    <Button color="inherit" size="small" onClick={() => navigate('/collection')}>
                      View collection
                    </Button>
                    <Tooltip title="Dismiss">
                      <IconButton size="small" color="inherit" aria-label="Dismiss message" onClick={clearStatus}>
                        <ClearRounded fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </Stack>
                ) : undefined}
                sx={{ mt: 3 }}
              >
                {statusMessage}
              </Alert>
            );
          })()}

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mt: 4 }}>
            <Button ref={saveButtonRef} type="submit" variant="contained" size="large" disabled={isSaving || !genres.length || Boolean(genreError) || (isEditing && !editingEditionId) || uploadingCovers.front || uploadingCovers.back || rotatingCovers.front || rotatingCovers.back} startIcon={isSaving ? <CircularProgress size={18} /> : undefined}>
              {isSaving ? 'Saving...' : isEditing ? 'Save changes' : 'Save to collection'}
            </Button>
            {isEditing
              ? <Button variant="outlined" size="large" onClick={() => requestNavigation('/collection')}>Cancel</Button>
              : <Button variant="outlined" size="large" disabled={!hasIntakeContent || isSaving} onClick={() => setConfirmResetOpen(true)}>Reset form</Button>}
          </Stack>
          {(uploadingCovers.front || uploadingCovers.back || rotatingCovers.front || rotatingCovers.back || !genres.length) && !isSaving && (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
              {uploadingCovers.front || uploadingCovers.back
                ? 'Wait for cover photo uploads to finish before saving.'
                : rotatingCovers.front || rotatingCovers.back
                  ? 'Wait for cover rotation to finish before saving.'
                  : genreError
                    ? (isLoadingGenres ? 'Retrying genre list...' : 'Genres could not be loaded; saving is unavailable.')
                    : 'Loading genres before saving is enabled...'}
            </Typography>
          )}
        </Box>
        )}
      </Paper>

      <Dialog
        open={confirmResetOpen}
        onClose={() => setConfirmResetOpen(false)}
        aria-labelledby="confirm-reset-title"
        aria-describedby="confirm-reset-description"
        TransitionProps={{
          onExited: () => {
            if (justResetRef.current) {
              justResetRef.current = false;
              requestAnimationFrame(() => formRef.current?.querySelector<HTMLInputElement>('input[required]')?.focus());
            }
          },
        }}
      >
        <DialogTitle id="confirm-reset-title">Reset movie intake form?</DialogTitle>
        <DialogContent>
          <DialogContentText id="confirm-reset-description">
            This will clear all entered fields, metadata search results, and attached cover previews.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button autoFocus onClick={() => setConfirmResetOpen(false)}>Keep editing</Button>
          <Button
            color="error"
            variant="contained"
            onClick={() => {
              justResetRef.current = true;
              resetIntake();
              setConfirmResetOpen(false);
            }}
          >
            Reset form
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog
        open={Boolean(pendingLeaveTarget)}
        onClose={() => setPendingLeaveTarget(null)}
        aria-labelledby="confirm-discard-title"
        aria-describedby="confirm-discard-description"
      >
        <DialogTitle id="confirm-discard-title">Discard unsaved changes?</DialogTitle>
        <DialogContent>
          <DialogContentText id="confirm-discard-description">
            You have unsaved changes on this movie edition. Leaving now will discard them.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button autoFocus onClick={() => setPendingLeaveTarget(null)}>Keep editing</Button>
          <Button
            color="error"
            variant="contained"
            onClick={() => {
              const target = pendingLeaveTarget;
              setPendingLeaveTarget(null);
              setIsDirty(false);
              if (target) navigate(target);
            }}
          >
            Discard changes
          </Button>
        </DialogActions>
      </Dialog>
    </Container>
  );
}
