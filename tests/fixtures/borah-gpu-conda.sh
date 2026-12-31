#!/bin/bash
#SBATCH --job-name=train
#SBATCH --partition=gpu
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=8
#SBATCH --mem=64G
#SBATCH --gres=gpu:L40:1
#SBATCH --time=1-06:30:00
#SBATCH --output=logs/%x-%j.out
#SBATCH --error=logs/%x-%j.err
#SBATCH --mail-type=END,FAIL
#SBATCH --mail-user=someone@example.edu

echo "Job $SLURM_JOB_ID started on $(hostname) at $(date)"

eval "$(conda shell.bash hook)"
conda activate torch
export OMP_NUM_THREADS=$SLURM_CPUS_PER_TASK

# train the model
python train.py --epochs 20
python evaluate.py
