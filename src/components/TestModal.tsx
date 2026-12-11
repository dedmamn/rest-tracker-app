import React, { useState, useEffect } from 'react';
import {
    Dialog,
    DialogTitle,
    DialogContent,
    DialogActions,
    Button,
    Typography,
    Box,
    RadioGroup,
    FormControlLabel,
    Radio,
    FormControl,
    LinearProgress,
    Alert,
    Divider,
    IconButton
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import { Close, Psychology, NavigateNext, NavigateBefore } from '@mui/icons-material';
import { TestQuestion, TestAnswer } from '../types';
import { testQuestions, testInstructions } from '../data/testData';
import { shuffleQuestions } from '../utils/testUtils';

interface TestModalProps {
    open: boolean;
    onClose: () => void;
    onComplete: (answers: TestAnswer[]) => void;
    showWarning?: boolean;
}

const SCORE_OPTIONS: Array<{ score: number; label: string }> = [
    { score: 0, label: 'Никогда / почти никогда' },
    { score: 1, label: 'Редко (1-2 раза)' },
    { score: 2, label: 'Иногда (3-4 раза)' },
    { score: 3, label: 'Часто' },
    { score: 4, label: 'Очень часто' },
    { score: 5, label: 'Постоянно' }
];

const TestModal: React.FC<TestModalProps> = ({ open, onClose, onComplete, showWarning = true }) => {
    const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
    const [answers, setAnswers] = useState<TestAnswer[]>([]);
    const [shuffledQuestions, setShuffledQuestions] = useState<TestQuestion[]>([]);
    const [showInstructions, setShowInstructions] = useState(true);
    const [hasShownWarning, setHasShownWarning] = useState(false);

    // Перемешиваем вопросы при открытии теста
    useEffect(() => {
        if (open) {
            setShuffledQuestions(shuffleQuestions(testQuestions));
            setCurrentQuestionIndex(0);
            setAnswers([]);
            setShowInstructions(true);
            setHasShownWarning(false);
        }
    }, [open]);

    const currentQuestion = shuffledQuestions[currentQuestionIndex];
    const progress = ((currentQuestionIndex + 1) / shuffledQuestions.length) * 100;

    const handleAnswerChange = (questionId: number, score: number) => {
        setAnswers(prev => {
            const existing = prev.find(a => a.questionId === questionId);
            if (existing) {
                return prev.map(a => 
                    a.questionId === questionId ? { ...a, score } : a
                );
            } else {
                return [...prev, { questionId, score }];
            }
        });
    };

    const getCurrentAnswer = (): number | undefined => {
        return answers.find(a => a.questionId === currentQuestion?.id)?.score;
    };

    const canGoNext = (): boolean => {
        if (!currentQuestion) return false;
        return getCurrentAnswer() !== undefined;
    };

    const handleNext = () => {
        if (currentQuestionIndex < shuffledQuestions.length - 1) {
            setCurrentQuestionIndex(prev => prev + 1);
        } else {
            // Проверяем, что все вопросы отвечены
            const allAnswered = shuffledQuestions.every(q => 
                answers.some(a => a.questionId === q.id)
            );
            
            if (allAnswered) {
                onComplete(answers);
            }
        }
    };

    const handlePrevious = () => {
        if (currentQuestionIndex > 0) {
            setCurrentQuestionIndex(prev => prev - 1);
        }
    };

    const handleClose = () => {
        if (!hasShownWarning && answers.length > 0 && showWarning) {
            setHasShownWarning(true);
            return;
        }
        onClose();
    };

    const handleStartTest = () => {
        setShowInstructions(false);
    };

    const answeredCount = answers.length;
    const isLastQuestion = currentQuestionIndex === shuffledQuestions.length - 1;
    const allAnswered = shuffledQuestions.length > 0 && 
        shuffledQuestions.every(q => answers.some(a => a.questionId === q.id));

    if (showInstructions) {
        return (
            <Dialog 
                open={open} 
                onClose={handleClose}
                maxWidth="sm" 
                fullWidth
                PaperProps={{
                    sx: { 
                        borderRadius: 3,
                        maxHeight: '90vh'
                    }
                }}
            >
                <DialogTitle sx={{ 
                    display: 'flex', 
                    alignItems: 'center', 
                    gap: 1,
                    pb: 1
                }}>
                    <Psychology color="primary" />
                    <Typography variant="h6" component="span" sx={{ flexGrow: 1 }}>
                        Тест на усталость
                    </Typography>
                    <IconButton onClick={handleClose} size="small">
                        <Close />
                    </IconButton>
                </DialogTitle>
                
                <DialogContent sx={{ pb: 2 }}>
                    <Typography variant="h6" sx={{ mb: 2, fontWeight: 600 }}>
                        {testInstructions.title}
                    </Typography>
                    
                    <Typography variant="body1" sx={{ mb: 3, whiteSpace: 'pre-line' }}>
                        {testInstructions.instructions}
                    </Typography>

                    <Alert severity="info" sx={{ mb: 2 }}>
                        {testInstructions.warning}
                    </Alert>

                    <Box sx={{ 
                        display: 'flex', 
                        alignItems: 'center', 
                        gap: 1, 
                        mb: 2,
                        p: 2,
                        bgcolor: 'background.default',
                        borderRadius: 2
                    }}>
                        <Typography variant="body2" color="text.secondary">
                            <strong>Количество вопросов:</strong> {testQuestions.length}
                        </Typography>
                        <Divider orientation="vertical" flexItem />
                        <Typography variant="body2" color="text.secondary">
                            <strong>Примерное время:</strong> 5-10 мин
                        </Typography>
                    </Box>
                </DialogContent>

                <DialogActions sx={{ p: 3, pt: 1 }}>
                    <Button onClick={handleClose} variant="outlined">
                        Отмена
                    </Button>
                    <Button 
                        onClick={handleStartTest} 
                        variant="contained"
                        startIcon={<Psychology />}
                    >
                        Начать тест
                    </Button>
                </DialogActions>
            </Dialog>
        );
    }

    return (
        <Dialog 
            open={open} 
            onClose={handleClose}
            maxWidth="sm" 
            fullWidth
            PaperProps={{
                sx: { 
                    borderRadius: 3,
                    maxHeight: '90vh'
                }
            }}
        >
            <DialogTitle sx={{ 
                display: 'flex', 
                alignItems: 'center', 
                gap: 1,
                pb: 1
            }}>
                <Psychology color="primary" />
                <Box sx={{ flexGrow: 1 }}>
                    <Typography variant="h6" component="div">
                        Тест на усталость
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                        Вопрос {currentQuestionIndex + 1} из {shuffledQuestions.length}
                    </Typography>
                </Box>
                <IconButton onClick={handleClose} size="small">
                    <Close />
                </IconButton>
            </DialogTitle>
            
            <Box sx={{ px: 3 }}>
                <LinearProgress 
                    variant="determinate" 
                    value={progress} 
                    sx={{ height: 6, borderRadius: 3 }}
                />
                <Box sx={{ display: 'flex', justifyContent: 'space-between', mt: 1, mb: 2 }}>
                    <Typography variant="caption" color="text.secondary">
                        Прогресс: {Math.round(progress)}%
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                        Отвечено: {answeredCount}/{shuffledQuestions.length}
                    </Typography>
                </Box>
            </Box>

            {hasShownWarning && answers.length > 0 && (
                <Alert severity="warning" sx={{ mx: 3, mb: 2 }}>
                    Вы уверены, что хотите прервать тест? Для получения результатов необходимо ответить на все вопросы.
                </Alert>
            )}

            <DialogContent sx={{ pt: 0 }}>
                {currentQuestion && (
                    <Box>
                        <Box
                            sx={(theme) => ({
                                p: { xs: 1.75, sm: 2.25 },
                                mb: 2,
                                borderRadius: 2.5,
                                bgcolor: alpha(
                                    theme.palette.primary.main,
                                    theme.palette.mode === 'dark' ? 0.14 : 0.08
                                ),
                                border: '1px solid',
                                borderColor: alpha(
                                    theme.palette.primary.main,
                                    theme.palette.mode === 'dark' ? 0.3 : 0.2
                                ),
                                borderLeft: `4px solid ${theme.palette.primary.main}`
                            })}
                        >
                            <Typography
                                variant="caption"
                                sx={{
                                    display: 'block',
                                    mb: 0.5,
                                    color: 'primary.main',
                                    fontWeight: 600,
                                    textTransform: 'uppercase',
                                    letterSpacing: '0.04em'
                                }}
                            >
                                Как часто за последние 2 недели
                            </Typography>
                            <Typography
                                id="test-question-label"
                                variant="h6"
                                component="h3"
                                sx={{
                                    fontWeight: 700,
                                    lineHeight: 1.35,
                                    color: 'text.primary',
                                    fontSize: { xs: '1.1rem', sm: '1.25rem' }
                                }}
                            >
                                {currentQuestion.text}
                            </Typography>
                        </Box>

                        <FormControl component="fieldset" fullWidth>
                            <RadioGroup
                                aria-labelledby="test-question-label"
                                value={getCurrentAnswer()?.toString() || ''}
                                onChange={(e) => handleAnswerChange(currentQuestion.id, parseInt(e.target.value, 10))}
                                sx={{ gap: 0.75 }}
                            >
                                {SCORE_OPTIONS.map(({ score, label }) => {
                                    const isSelected = getCurrentAnswer() === score;

                                    return (
                                        <FormControlLabel
                                            key={score}
                                            value={score.toString()}
                                            control={<Radio size="small" sx={{ p: 0.75 }} />}
                                            label={
                                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
                                                    <Box
                                                        component="span"
                                                        sx={(theme) => ({
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'center',
                                                            width: 24,
                                                            height: 24,
                                                            borderRadius: 1.5,
                                                            fontSize: '0.8rem',
                                                            fontWeight: 700,
                                                            flexShrink: 0,
                                                            bgcolor: isSelected
                                                                ? theme.palette.primary.main
                                                                : alpha(
                                                                    theme.palette.text.primary,
                                                                    theme.palette.mode === 'dark' ? 0.12 : 0.08
                                                                ),
                                                            color: isSelected
                                                                ? theme.palette.primary.contrastText
                                                                : theme.palette.text.secondary,
                                                            transition: 'background-color 0.15s ease, color 0.15s ease'
                                                        })}
                                                    >
                                                        {score}
                                                    </Box>
                                                    <Typography
                                                        variant="body2"
                                                        sx={{
                                                            fontWeight: isSelected ? 600 : 400,
                                                            color: isSelected ? 'text.primary' : 'text.secondary'
                                                        }}
                                                    >
                                                        {label}
                                                    </Typography>
                                                </Box>
                                            }
                                            sx={(theme) => ({
                                                m: 0,
                                                px: 1.25,
                                                py: 0.5,
                                                width: '100%',
                                                borderRadius: 2,
                                                border: '1px solid',
                                                borderColor: isSelected
                                                    ? theme.palette.primary.main
                                                    : theme.palette.divider,
                                                bgcolor: isSelected
                                                    ? alpha(
                                                        theme.palette.primary.main,
                                                        theme.palette.mode === 'dark' ? 0.16 : 0.08
                                                    )
                                                    : 'transparent',
                                                transition: 'background-color 0.15s ease, border-color 0.15s ease',
                                                '&:hover': {
                                                    bgcolor: isSelected
                                                        ? alpha(
                                                            theme.palette.primary.main,
                                                            theme.palette.mode === 'dark' ? 0.2 : 0.12
                                                        )
                                                        : theme.palette.action.hover,
                                                    borderColor: isSelected
                                                        ? theme.palette.primary.main
                                                        : alpha(theme.palette.primary.main, 0.4)
                                                },
                                                '& .MuiFormControlLabel-label': {
                                                    width: '100%'
                                                }
                                            })}
                                        />
                                    );
                                })}
                            </RadioGroup>
                        </FormControl>
                    </Box>
                )}
            </DialogContent>

            <DialogActions sx={{ p: 3, pt: 1 }}>
                <Button 
                    onClick={handlePrevious}
                    disabled={currentQuestionIndex === 0}
                    startIcon={<NavigateBefore />}
                    variant="outlined"
                >
                    Назад
                </Button>
                
                <Box sx={{ flexGrow: 1 }} />
                
                {hasShownWarning && (
                    <>
                        <Button onClick={() => setHasShownWarning(false)}>
                            Продолжить тест
                        </Button>
                        <Button onClick={onClose} color="error">
                            Прервать тест
                        </Button>
                    </>
                )}
                
                {!hasShownWarning && (
                    <Button 
                        onClick={handleNext}
                        disabled={!canGoNext()}
                        endIcon={isLastQuestion ? undefined : <NavigateNext />}
                        variant="contained"
                    >
                        {isLastQuestion ? 
                            (allAnswered ? 'Получить результаты' : 'Ответьте на все вопросы') : 
                            'Далее'
                        }
                    </Button>
                )}
            </DialogActions>
        </Dialog>
    );
};

export default TestModal;