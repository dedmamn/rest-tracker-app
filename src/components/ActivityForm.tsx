import React, { useState, useEffect } from 'react';
import {
    Dialog,
    DialogTitle,
    DialogContent,
    DialogActions,
    TextField,
    Button,
    FormControl,
    InputLabel,
    Select,
    MenuItem,
    Box,
    Chip,
    Typography,
    Switch,
    FormControlLabel,
    Grid,
    Autocomplete,
    Tabs,
    Tab
} from '@mui/material';
import { Activity, ActivityType, Recurrence } from '../types';
import { PREDEFINED_ACTIVITIES, ACTIVITY_TYPE_LABELS } from '../data/predefinedActivities';
import { v4 as uuidv4 } from 'uuid';

interface ActivityFormProps {
    open: boolean;
    onClose: () => void;
    onSubmit: (activity: Activity) => void;
    editActivity?: Activity;
    defaultDuration?: number;
}

const DEFAULT_RECURRENCE: Recurrence = {
    frequency: 'weekly',
    interval: 1,
    daysOfWeek: []
};

const ActivityForm: React.FC<ActivityFormProps> = ({
    open,
    onClose,
    onSubmit,
    editActivity,
    defaultDuration = 30
}) => {
    const [name, setName] = useState('');
    const [description, setDescription] = useState('');
    const [activityType, setActivityType] = useState<ActivityType>(ActivityType.PHYSICAL);
    const [duration, setDuration] = useState<number | string>(defaultDuration);
    const [hasRecurrence, setHasRecurrence] = useState(false);
    const [recurrence, setRecurrence] = useState<Recurrence>(DEFAULT_RECURRENCE);
    const [isActive, setIsActive] = useState(true);
    const [inputMode, setInputMode] = useState<'predefined' | 'custom'>('predefined');

    // Синхронизируем состояние формы при открытии или смене редактируемой активности
    useEffect(() => {
        if (!open) return;

        if (editActivity) {
            setName(editActivity.name);
            setDescription(editActivity.description || '');
            setActivityType(editActivity.type);
            setDuration(editActivity.duration ?? defaultDuration);
            setHasRecurrence(Boolean(editActivity.recurrence));
            setRecurrence(editActivity.recurrence || DEFAULT_RECURRENCE);
            setIsActive(editActivity.isActive);
            setInputMode('custom');
        } else {
            setName('');
            setDescription('');
            setActivityType(ActivityType.PHYSICAL);
            setDuration(defaultDuration);
            setHasRecurrence(false);
            setRecurrence(DEFAULT_RECURRENCE);
            setIsActive(true);
            setInputMode('predefined');
        }
    }, [open, editActivity, defaultDuration]);

    const handleTypeChange = (newType: ActivityType) => {
        setActivityType(newType);
        if (!editActivity && inputMode === 'predefined') {
            setName('');
            setDescription('');
        }
    };

    const frequencyLabels = {
        daily: 'Ежедневно',
        weekly: 'Еженедельно',
        monthly: 'Ежемесячно'
    };

    const daysOfWeek = [
        { value: 1, label: 'Пн' },
        { value: 2, label: 'Вт' },
        { value: 3, label: 'Ср' },
        { value: 4, label: 'Чт' },
        { value: 5, label: 'Пт' },
        { value: 6, label: 'Сб' },
        { value: 0, label: 'Вс' }
    ];

    const handleSubmit = () => {
        const parsedDuration = typeof duration === 'string' && duration === ''
            ? defaultDuration
            : Number(duration);
        const finalDuration = Number.isFinite(parsedDuration) && parsedDuration > 0
            ? parsedDuration
            : defaultDuration;

        const normalizedRecurrence: Recurrence | undefined = hasRecurrence
            ? {
                ...recurrence,
                interval: Number.isFinite(recurrence.interval) && recurrence.interval >= 1
                    ? recurrence.interval
                    : 1
            }
            : undefined;

        const activity: Activity = {
            id: editActivity?.id || uuidv4(),
            name: name.trim(),
            description: description.trim() || undefined,
            type: activityType,
            duration: finalDuration,
            recurrence: normalizedRecurrence,
            createdAt: editActivity?.createdAt || new Date(),
            completedDates: editActivity?.completedDates || [],
            isActive: editActivity ? isActive : true
        };

        onSubmit(activity);
        handleClose();
    };

    const handleClose = () => {
        setName('');
        setDescription('');
        setActivityType(ActivityType.PHYSICAL);
        setDuration(defaultDuration);
        setHasRecurrence(false);
        setRecurrence(DEFAULT_RECURRENCE);
        setIsActive(true);
        setInputMode('predefined');
        onClose();
    };

    const handlePredefinedActivitySelect = (selectedActivity: { name: string; description?: string; duration?: number } | null) => {
        if (selectedActivity) {
            setName(selectedActivity.name);
            setDescription(selectedActivity.description || '');
            setDuration(selectedActivity.duration || defaultDuration);
        } else {
            setName('');
            setDescription('');
        }
    };

    const toggleDayOfWeek = (day: number) => {
        setRecurrence(prev => ({
            ...prev,
            daysOfWeek: prev.daysOfWeek?.includes(day)
                ? prev.daysOfWeek.filter(d => d !== day)
                : [...(prev.daysOfWeek || []), day]
        }));
    };

    return (
        <Dialog
            open={open}
            onClose={handleClose}
            fullWidth
            maxWidth="sm"
            PaperProps={{
                sx: {
                    borderRadius: '16px',
                    margin: '16px'
                }
            }}
        >
            <DialogTitle sx={{ pb: 1 }}>
                {editActivity ? 'Редактировать активность' : 'Новая активность отдыха'}
            </DialogTitle>

            <DialogContent>
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3, pt: 1 }}>
                    <FormControl fullWidth>
                        <InputLabel>Тип отдыха</InputLabel>
                        <Select
                            value={activityType}
                            onChange={(e) => handleTypeChange(e.target.value as ActivityType)}
                            label="Тип отдыха"
                        >
                            {Object.entries(ACTIVITY_TYPE_LABELS).map(([key, label]) => (
                                <MenuItem key={key} value={key}>
                                    {label}
                                </MenuItem>
                            ))}
                        </Select>
                    </FormControl>

                    {!editActivity && (
                        <Box sx={{ borderBottom: 1, borderColor: 'divider' }}>
                            <Tabs
                                value={inputMode}
                                onChange={(_, newValue) => setInputMode(newValue)}
                                aria-label="input mode tabs"
                            >
                                <Tab label="Из списка" value="predefined" />
                                <Tab label="Своя активность" value="custom" />
                            </Tabs>
                        </Box>
                    )}

                    {inputMode === 'predefined' && !editActivity && (
                        <Autocomplete
                            options={PREDEFINED_ACTIVITIES[activityType] || []}
                            getOptionLabel={(option) => option.name}
                            onChange={(_, value) => handlePredefinedActivitySelect(value)}
                            value={PREDEFINED_ACTIVITIES[activityType]?.find(item => item.name === name) || null}
                            renderInput={(params) => (
                                <TextField
                                    {...params}
                                    label="Выберите активность"
                                    variant="outlined"
                                />
                            )}
                            renderOption={(props, option) => (
                                <Box component="li" {...props}>
                                    <Box>
                                        <Typography variant="body2">{option.name}</Typography>
                                        {option.duration && (
                                            <Typography variant="caption" color="text.secondary">
                                                {option.duration} мин.
                                            </Typography>
                                        )}
                                    </Box>
                                </Box>
                            )}
                            fullWidth
                        />
                    )}

                    {(inputMode === 'custom' || editActivity) && (
                        <TextField
                            label="Название"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            fullWidth
                            required
                            variant="outlined"
                        />
                    )}

                    <TextField
                        label="Описание (необязательно)"
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        fullWidth
                        multiline
                        rows={2}
                        variant="outlined"
                    />

                    <TextField
                        label="Продолжительность (минуты)"
                        type="number"
                        value={duration}
                        onChange={(e) => {
                            const value = e.target.value;
                            if (value === '') {
                                setDuration('');
                            } else {
                                const numValue = Number(value);
                                if (!isNaN(numValue)) {
                                    setDuration(numValue);
                                }
                            }
                        }}
                        fullWidth
                        inputProps={{ min: 5, max: 480 }}
                    />

                    {editActivity && (
                        <FormControlLabel
                            control={
                                <Switch
                                    checked={isActive}
                                    onChange={(e) => setIsActive(e.target.checked)}
                                />
                            }
                            label={isActive ? 'Активная (показывать в списке)' : 'В архиве'}
                        />
                    )}

                    <FormControlLabel
                        control={
                            <Switch
                                checked={hasRecurrence}
                                onChange={(e) => setHasRecurrence(e.target.checked)}
                            />
                        }
                        label="Настроить регулярность"
                    />

                    {hasRecurrence && (
                        <Box sx={{ pl: 2, borderLeft: '3px solid', borderColor: 'primary.light' }}>
                            <Grid container spacing={2}>
                                <Grid item xs={6}>
                                    <FormControl fullWidth size="small">
                                        <InputLabel>Частота</InputLabel>
                                        <Select
                                            value={recurrence.frequency}
                                            onChange={(e) => setRecurrence(prev => ({
                                                ...prev,
                                                frequency: e.target.value as 'daily' | 'weekly' | 'monthly'
                                            }))}
                                            label="Частота"
                                        >
                                            {Object.entries(frequencyLabels).map(([key, label]) => (
                                                <MenuItem key={key} value={key}>
                                                    {label}
                                                </MenuItem>
                                            ))}
                                        </Select>
                                    </FormControl>
                                </Grid>

                                <Grid item xs={6}>
                                    <TextField
                                        label="Каждые N дней/недель"
                                        type="number"
                                        size="small"
                                        value={recurrence.interval}
                                        onChange={(e) => setRecurrence(prev => ({
                                            ...prev,
                                            interval: Math.max(1, Number(e.target.value) || 1)
                                        }))}
                                        fullWidth
                                        inputProps={{ min: 1, max: 30 }}
                                    />
                                </Grid>
                            </Grid>

                            {recurrence.frequency === 'weekly' && (
                                <Box sx={{ mt: 2 }}>
                                    <Typography variant="body2" sx={{ mb: 1 }}>
                                        Дни недели:
                                    </Typography>
                                    <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                                        {daysOfWeek.map(day => (
                                            <Chip
                                                key={day.value}
                                                label={day.label}
                                                clickable
                                                color={recurrence.daysOfWeek?.includes(day.value) ? 'primary' : 'default'}
                                                onClick={() => toggleDayOfWeek(day.value)}
                                                size="small"
                                            />
                                        ))}
                                    </Box>
                                </Box>
                            )}
                        </Box>
                    )}
                </Box>
            </DialogContent>

            <DialogActions sx={{ p: 3, pt: 1 }}>
                <Button onClick={handleClose} color="inherit">
                    Отмена
                </Button>
                <Button
                    onClick={handleSubmit}
                    variant="contained"
                    disabled={!name.trim()}
                    sx={{ borderRadius: '8px' }}
                >
                    {editActivity ? 'Сохранить' : 'Создать'}
                </Button>
            </DialogActions>
        </Dialog>
    );
};

export default ActivityForm;
