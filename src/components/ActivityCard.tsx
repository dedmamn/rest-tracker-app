import React from 'react';
import {
    Card,
    CardContent,
    CardActions,
    Typography,
    Chip,
    IconButton,
    Box,
    LinearProgress,
    Tooltip
} from '@mui/material';
import {
    FitnessCenter,
    Favorite,
    Psychology,
    People,
    Brush,
    Visibility,
    SelfImprovement,
    Park,
    Weekend,
    PlayArrow,
    Edit,
    Delete,
    CheckCircle
} from '@mui/icons-material';
import { Activity, ActivityType } from '../types';

interface ActivityCardProps {
    activity: Activity;
    onComplete: (activityId: string) => void;
    onEdit: (activity: Activity) => void;
    onDelete: (activityId: string) => void;
}

interface ActivityTypeMeta {
    label: string;
    color: string;
    icon: React.ReactNode;
}

const ACTIVITY_TYPE_META: Record<ActivityType, ActivityTypeMeta> = {
    [ActivityType.PHYSICAL]: {
        label: 'Физический',
        color: '#FF6B6B',
        icon: <FitnessCenter />
    },
    [ActivityType.EMOTIONAL]: {
        label: 'Эмоциональный',
        color: '#FF9F43',
        icon: <Favorite />
    },
    [ActivityType.MENTAL]: {
        label: 'Ментальный',
        color: '#4ECDC4',
        icon: <Psychology />
    },
    [ActivityType.SOCIAL]: {
        label: 'Социальный',
        color: '#45B7D1',
        icon: <People />
    },
    [ActivityType.SENSORY]: {
        label: 'Сенсорный',
        color: '#A55EEA',
        icon: <Visibility />
    },
    [ActivityType.SPIRITUAL]: {
        label: 'Духовный',
        color: '#6C5CE7',
        icon: <SelfImprovement />
    },
    [ActivityType.CREATIVE]: {
        label: 'Творческий',
        color: '#26DE81',
        icon: <Brush />
    },
    [ActivityType.OUTDOOR]: {
        label: 'На свежем воздухе',
        color: '#2ECC71',
        icon: <Park />
    },
    [ActivityType.PASSIVE]: {
        label: 'Пассивный',
        color: '#95A5A6',
        icon: <Weekend />
    }
};

const FALLBACK_META: ActivityTypeMeta = {
    label: 'Отдых',
    color: '#95A5A6',
    icon: <FitnessCenter />
};

const ActivityCard: React.FC<ActivityCardProps> = ({
    activity,
    onComplete,
    onEdit,
    onDelete
}) => {
    const typeMeta = ACTIVITY_TYPE_META[activity.type] || FALLBACK_META;

    const getRecurrenceText = () => {
        if (!activity.recurrence) return null;

        const { frequency, interval, daysOfWeek } = activity.recurrence;

        if (frequency === 'daily') {
            return interval === 1 ? 'Ежедневно' : `Каждые ${interval} дн.`;
        }
        if (frequency === 'weekly') {
            if (daysOfWeek && daysOfWeek.length > 0) {
                const dayNames = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
                return daysOfWeek.map(day => dayNames[day]).join(', ');
            }
            return interval === 1 ? 'Еженедельно' : `Каждые ${interval} нед.`;
        }
        if (frequency === 'monthly') {
            return interval === 1 ? 'Ежемесячно' : `Каждые ${interval} мес.`;
        }

        return null;
    };

    // Вычисляем прогресс выполнения за текущую неделю
    const getWeeklyProgress = () => {
        if (!activity.recurrence || activity.recurrence.frequency !== 'weekly') return null;

        const today = new Date();
        const startOfWeek = new Date(today);
        startOfWeek.setDate(today.getDate() - today.getDay());
        startOfWeek.setHours(0, 0, 0, 0);

        const endOfWeek = new Date(startOfWeek);
        endOfWeek.setDate(startOfWeek.getDate() + 6);
        endOfWeek.setHours(23, 59, 59, 999);

        const completedThisWeek = activity.completedDates.filter(date => {
            const completedDate = new Date(date);
            return completedDate >= startOfWeek && completedDate <= endOfWeek;
        }).length;

        const expectedDays = activity.recurrence.daysOfWeek?.length || 7;
        const progress = Math.min((completedThisWeek / expectedDays) * 100, 100);

        return { progress, completed: completedThisWeek, expected: expectedDays };
    };

    const weeklyProgress = getWeeklyProgress();
    const isCompletedToday = activity.completedDates.some(date => {
        const completedDate = new Date(date);
        const today = new Date();
        return completedDate.toDateString() === today.toDateString();
    });

    return (
        <Card
            sx={{
                borderRadius: '16px',
                overflow: 'visible',
                position: 'relative',
                opacity: activity.isActive ? 1 : 0.78,
                '&:hover': {
                    boxShadow: '0 4px 20px rgba(0,0,0,0.12)',
                    transform: 'translateY(-2px)',
                    transition: 'all 0.3s ease'
                }
            }}
        >
            <Box
                sx={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    right: 0,
                    height: '4px',
                    backgroundColor: typeMeta.color,
                    borderRadius: '16px 16px 0 0'
                }}
            />

            <CardContent sx={{ pb: 1 }}>
                <Box sx={{ display: 'flex', alignItems: 'flex-start', mb: 2 }}>
                    <Box
                        sx={{
                            mr: 2,
                            mt: 0.5,
                            color: typeMeta.color
                        }}
                    >
                        {typeMeta.icon}
                    </Box>
                    <Box sx={{ flexGrow: 1 }}>
                        <Typography variant="h6" component="h3" sx={{ mb: 0.5, fontWeight: 600 }}>
                            {activity.name}
                        </Typography>
                        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                            <Chip
                                label={typeMeta.label}
                                size="small"
                                sx={{
                                    backgroundColor: typeMeta.color,
                                    color: 'white',
                                    fontWeight: 500
                                }}
                            />
                            {!activity.isActive && (
                                <Chip label="В архиве" size="small" variant="outlined" />
                            )}
                        </Box>
                    </Box>
                </Box>

                {activity.description && (
                    <Typography
                        variant="body2"
                        color="text.secondary"
                        sx={{ mb: 2 }}
                    >
                        {activity.description}
                    </Typography>
                )}

                <Box sx={{ display: 'flex', gap: 1, mb: 2, flexWrap: 'wrap' }}>
                    {activity.duration && (
                        <Chip
                            label={`${activity.duration} мин`}
                            size="small"
                            variant="outlined"
                        />
                    )}
                    {getRecurrenceText() && (
                        <Chip
                            label={getRecurrenceText()}
                            size="small"
                            variant="outlined"
                        />
                    )}
                    {isCompletedToday && (
                        <Chip
                            label="Выполнено сегодня"
                            size="small"
                            color="success"
                        />
                    )}
                </Box>

                {weeklyProgress && (
                    <Box sx={{ mb: 2 }}>
                        <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 1 }}>
                            <Typography variant="body2" color="text.secondary">
                                Прогресс недели
                            </Typography>
                            <Typography variant="body2" color="text.secondary">
                                {weeklyProgress.completed}/{weeklyProgress.expected}
                            </Typography>
                        </Box>
                        <LinearProgress
                            variant="determinate"
                            value={weeklyProgress.progress}
                            sx={{ borderRadius: '4px', height: '6px' }}
                        />
                    </Box>
                )}
            </CardContent>

            <CardActions sx={{ justifyContent: 'space-between', px: 2, pb: 2 }}>
                <Tooltip title={isCompletedToday ? 'Отменить выполнение' : 'Выполнить активность'}>
                    <IconButton
                        color="primary"
                        onClick={() => onComplete(activity.id)}
                        sx={{
                            backgroundColor: isCompletedToday ? 'success.light' : 'primary.main',
                            color: 'white',
                            '&:hover': {
                                backgroundColor: isCompletedToday ? 'success.main' : 'primary.dark'
                            }
                        }}
                    >
                        {isCompletedToday ? <CheckCircle /> : <PlayArrow />}
                    </IconButton>
                </Tooltip>

                <Box>
                    <Tooltip title="Редактировать">
                        <IconButton
                            onClick={() => onEdit(activity)}
                            size="small"
                        >
                            <Edit />
                        </IconButton>
                    </Tooltip>
                    <Tooltip title="Удалить">
                        <IconButton
                            onClick={() => onDelete(activity.id)}
                            size="small"
                            color="error"
                        >
                            <Delete />
                        </IconButton>
                    </Tooltip>
                </Box>
            </CardActions>
        </Card>
    );
};

export default ActivityCard;
