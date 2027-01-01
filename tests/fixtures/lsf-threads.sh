#!/bin/bash
#BSUB -J "train[1-10]%2"
#BSUB -q gpu
#BSUB -n 8
#BSUB -R "span[hosts=1]"
#BSUB -R "rusage[mem=8GB]"
#BSUB -gpu "num=1:gmodel=TeslaV100"
#BSUB -W 30:30
#BSUB -o logs/train-%J_%I.out
#BSUB -B
#BSUB -N
#BSUB -u someone@example.edu

echo "Job $LSB_JOBID started on $(hostname) at $(date)"
echo "Array task $LSB_JOBINDEX"

eval "$(conda shell.bash hook)"
conda activate torch
export OMP_NUM_THREADS=8

python run.py $LSB_JOBINDEX
