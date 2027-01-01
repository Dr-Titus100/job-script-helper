#!/bin/bash
#SBATCH --job-name=train
#SBATCH --account=m1234
#SBATCH --qos=regular
#SBATCH --constraint=gpu
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=32
#SBATCH --gres=gpu:4
#SBATCH --time=12:00:00
#SBATCH --output=slurm-%j.out

echo "Job $SLURM_JOB_ID started on $(hostname) at $(date)"

module load pytorch
export OMP_NUM_THREADS=$SLURM_CPUS_PER_TASK

srun python train.py
